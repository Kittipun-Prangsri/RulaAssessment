import { useEffect, useState } from 'react';
import { signInWithCustomToken } from 'firebase/auth';
import { auth } from '../lib/firebase';

/**
 * LineCallback
 * ------------
 * หน้าที่ LINE redirect กลับมาหลังผู้ใช้กด "อนุญาต" — แลก code เป็น Firebase custom token
 */
export default function LineCallback({ onAuthSuccess }) {
  const [error, setError] = useState('');

  useEffect(() => {
    (async () => {
      const params = new URLSearchParams(window.location.search);
      const code = params.get('code');
      const state = params.get('state');
      const expectedState = sessionStorage.getItem('line_login_state');
      sessionStorage.removeItem('line_login_state');

      if (!code || !state || state !== expectedState) {
        setError('เซสชันเข้าสู่ระบบไม่ถูกต้องหรือหมดอายุ กรุณาลองใหม่');
        return;
      }

      try {
        const res = await fetch(`${import.meta.env.VITE_API_URL}/api/auth/line-callback`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            code,
            redirectUri: `${window.location.origin}/line/callback`,
          }),
        });

        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.error || 'เข้าสู่ระบบด้วย LINE ไม่สำเร็จ');
        }

        const { customToken } = await res.json();
        const { user } = await signInWithCustomToken(auth, customToken);
        window.history.replaceState({}, '', '/');
        onAuthSuccess(user);
      } catch (err) {
        console.error('LINE callback error:', err);
        setError(err.message || 'เข้าสู่ระบบด้วย LINE ไม่สำเร็จ');
      }
    })();
  }, [onAuthSuccess]);

  return (
    <div className="auth-container">
      <div className="auth-card">
        <header className="auth-header">
          <h2>ระบบประเมิน RULA</h2>
        </header>
        {error ? (
          <>
            <div className="auth-message error">{error}</div>
            <button className="btn-primary auth-submit" onClick={() => { window.history.replaceState({}, '', '/'); window.location.reload(); }}>
              กลับไปเข้าสู่ระบบ
            </button>
          </>
        ) : (
          <p className="auth-subtitle">กำลังเข้าสู่ระบบด้วย LINE...</p>
        )}
      </div>
    </div>
  );
}
