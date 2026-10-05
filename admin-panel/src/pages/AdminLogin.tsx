import React, { useState } from 'react';
import { GoogleLogin, CredentialResponse } from '@react-oauth/google';
import { ShieldCheck, AlertCircle } from 'lucide-react';
import { adminLogin, storeSession } from '../services/api';

interface AdminLoginProps {
  onLogin: () => void;
}

const AdminLogin: React.FC<AdminLoginProps> = ({ onLogin }) => {
  const [error, setError] = useState<string | null>(null);

  const handleGoogleSuccess = async (credentialResponse: CredentialResponse) => {
    setError(null);
    try {
      const idToken = credentialResponse.credential;
      if (!idToken) {
        setError('Failed to get credentials from Google. Please try again.');
        return;
      }

      // Dedicated admin endpoint: it enforces the admin-role check
      // server-side and returns a short-lived, revocable admin-audience
      // token. The old flow called the mobile /auth/google endpoint and then
      // checked `user.role` here in the browser — a client-side check on a
      // token that was already fully privileged by the time it was issued.
      const response = await adminLogin(idToken);
      const { token, user } = response.data;

      storeSession(token, user);
      onLogin();
    } catch (error: any) {
      console.error('Admin login error:', error);
      setError(error.response?.data?.error || 'Login failed. Please try again.');
    }
  };

  const handleGoogleError = () => {
    setError('Google Sign-In failed. Please try again.');
  };

  return (
    <div className="min-h-screen bg-[#111] flex items-center justify-center">
      <div className="bg-[#1A1A1A] rounded-2xl border border-[#333] p-12 w-full max-w-md text-center shadow-2xl">
        <div className="flex items-center justify-center mb-6">
          <ShieldCheck className="text-orange-400 mr-3" size={40} />
          <h1 className="text-3xl font-bold text-white">Admin Panel</h1>
        </div>
        <p className="text-gray-400 mb-8 text-sm">
          Sign in with your authorized Google account to access the admin dashboard.
        </p>
        {error ? (
          <div className="mb-6 flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-950/20 p-3 text-left">
            <AlertCircle className="text-red-400 shrink-0 mt-0.5" size={16} />
            <p className="text-red-300 text-sm">{error}</p>
          </div>
        ) : null}
        <div className="flex justify-center">
          <GoogleLogin
            onSuccess={handleGoogleSuccess}
            onError={handleGoogleError}
            theme="filled_black"
            shape="pill"
            size="large"
            text="signin_with"
            width={300}
          />
        </div>
        <p className="text-gray-600 text-xs mt-8">
          Only accounts with admin roles can access this panel.
        </p>
      </div>
    </div>
  );
};

export default AdminLogin;
