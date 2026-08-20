import { useEffect, useState } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { collection, addDoc, getDocs, doc, getDoc, orderBy, query } from 'firebase/firestore';
import { auth, db } from './lib/firebase';
import RulaAssessmentForm from './components/RulaAssessmentForm';
import RulaDashboard from './components/RulaDashboard';
import RulaAuth from './components/RulaAuth';
import LineCallback from './components/LineCallback';
import { RulaScoringService } from './lib/rulaScoringService';
import rulaTables from './data/rulaTables.json';
import './components/RulaAssessmentForm.css';

// ใช้คำนวณ preview ทันทีบนเครื่อง (offline-friendly)
const scoreCalculator = new RulaScoringService(rulaTables);

export default function App() {
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('dashboard');
  const [assessees, setAssessees] = useState([]);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [refreshTrigger, setRefreshTrigger] = useState(0);

  const loadAssessees = async () => {
    const snap = await getDocs(query(collection(db, 'assessees'), orderBy('fullName')));
    setAssessees(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
  };

  // ตรวจจับสถานะการล็อกอิน
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthLoading(false);
    });
    return unsubscribe;
  }, []);

  // โหลดรายชื่อผู้ถูกประเมินเมื่อผู้ใช้ล็อกอินสำเร็จ
  useEffect(() => {
    if (!user) return;
    loadAssessees().catch((error) => console.error('Cannot load assessees:', error));
  }, [user]);

  const handleCreateAssessee = async ({ fullName, employeeCode, position }) => {
    if (!auth.currentUser) throw new Error('กรุณาเข้าสู่ระบบก่อนเพิ่มผู้ถูกประเมิน');

    const profileSnap = await getDoc(doc(db, 'profiles', auth.currentUser.uid));
    const departmentId = profileSnap.exists() ? profileSnap.data().departmentId : null;
    if (!departmentId) throw new Error('บัญชีผู้ใช้ยังไม่ได้กำหนดแผนก');

    const newAssesseeData = {
      fullName: fullName.trim(),
      employeeCode: employeeCode.trim() || null,
      position: position.trim() || null,
      departmentId,
    };
    const docRef = await addDoc(collection(db, 'assessees'), newAssesseeData);
    const newAssessee = { id: docRef.id, ...newAssesseeData };

    setAssessees((current) => [...current, newAssessee].sort((a, b) => a.fullName.localeCompare(b.fullName, 'th')));
    return newAssessee;
  };

  const handleSubmit = async (payload) => {
    setSaving(true);
    setSaveMessage('');
    try {
      if (!auth.currentUser) throw new Error('กรุณาเข้าสู่ระบบก่อนบันทึกข้อมูล');

      // 1) ดึง ID token ปัจจุบันของผู้ใช้
      const idToken = await auth.currentUser.getIdToken();

      // 2) ส่งข้อมูลประเมินดิบไปยัง Node/Express API พร้อม Authorization Header
      const res = await fetch(`${import.meta.env.VITE_API_URL}/api/assessments`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          assesseeId: payload.assesseeId,
          taskDescription: payload.taskDescription,
          sides: payload.sides, // { right: {...}, left: {...} }
        }),
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new Error(errText || 'เกิดข้อผิดพลาดในการบันทึกข้อมูล');
      }

      const result = await res.json();
      setSaveMessage(
        `🎉 บันทึกสำเร็จ — คะแนนขวา: ${result.right.finalScore} / คะแนนซ้าย: ${result.left.finalScore}`
      );

      // สั่งให้แดชบอร์ดดึงข้อมูลใหม่
      setRefreshTrigger(prev => prev + 1);

      // ย้ายกลับไปหน้าแดชบอร์ดหลังจากผ่านไป 2 วินาที
      setTimeout(() => {
        setActiveTab('dashboard');
        setSaveMessage('');
      }, 2000);

    } catch (err) {
      setSaveMessage(`เกิดข้อผิดพลาด: ${err.message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleLogout = async () => {
    await signOut(auth);
    setUser(null);
  };

  if (authLoading) return null;

  // หน้า callback ที่ LINE redirect กลับมาหลังผู้ใช้กด "อนุญาต"
  if (window.location.pathname === '/line/callback') {
    return <LineCallback onAuthSuccess={(loggedInUser) => setUser(loggedInUser)} />;
  }

  // หากผู้ใช้ยังไม่ได้ล็อกอิน ให้แสดงหน้าล็อกอิน/ลงทะเบียน
  if (!user) {
    return <RulaAuth onAuthSuccess={(loggedInUser) => setUser(loggedInUser)} />;
  }

  return (
    <div className="app-container">
      <header className="app-header">
        <div className="app-header-inner">
          <button className="app-brand" onClick={() => setActiveTab('dashboard')} aria-label="ไปยังแดชบอร์ด">
            <span className="app-brand-mark"><img src="/rula-logo.png" alt="" /></span>
            <span><strong>RULA</strong><small>Assessment System</small></span>
          </button>

          <nav className="app-nav" aria-label="เมนูหลัก">
            <button className={`nav-tab ${activeTab === 'dashboard' ? 'active' : ''}`} onClick={() => setActiveTab('dashboard')}>
              <span className="nav-icon" aria-hidden="true">▦</span>แดชบอร์ด
            </button>
            <button className={`nav-tab ${activeTab === 'form' ? 'active' : ''}`} onClick={() => setActiveTab('form')}>
              <span className="nav-icon" aria-hidden="true">＋</span>ทำประเมิน
            </button>
          </nav>

          <div className="header-account">
            <div className="account-avatar" aria-hidden="true">{(user.displayName || user.email || 'U').slice(0, 1).toUpperCase()}</div>
            <div className="account-name"><span>ผู้ใช้งาน</span><b>{user.displayName || user.email || 'ไม่ระบุชื่อ'}</b></div>
            <button className="logout-btn" onClick={handleLogout} title="ออกจากระบบ" aria-label="ออกจากระบบ">↗</button>
          </div>
        </div>
      </header>

      {/* ควบคุมการแสดงผลตามแท็บ */}
      <main className="app-main">
        {activeTab === 'dashboard' ? (
          <RulaDashboard
            key={refreshTrigger}
            onNavigateToForm={() => setActiveTab('form')}
          />
        ) : (
          <div className="form-view-container">
            <RulaAssessmentForm
              assessees={assessees}
              scoreCalculator={scoreCalculator}
              onSubmit={handleSubmit}
              onCreateAssessee={handleCreateAssessee}
            />
            {saving && <p className="status-text saving">กำลังบันทึกข้อมูล...</p>}
            {saveMessage && <p className={`status-text ${saveMessage.includes('สำเร็จ') ? 'success' : 'error'}`}>{saveMessage}</p>}
          </div>
        )}
      </main>

      <footer className="app-footer">
        <div className="footer-inner">
          <div className="footer-brand">
            <span className="footer-mark"><img src="/rula-logo.png" alt="" /></span>
            <div>
              <strong>RULA Assessment System</strong>
              <span>ระบบสนับสนุนการประเมินท่าทางการทำงาน</span>
            </div>
          </div>
          <div className="footer-meta">
            <span>© {new Date().getFullYear()} RULA Assessment System</span>
            <span className="footer-divider" aria-hidden="true" />
            <span>สร้างโดย <b>Kittipun Prangsri</b></span>
          </div>
        </div>
      </footer>
    </div>
  );
}
