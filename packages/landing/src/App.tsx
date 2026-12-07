import React from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { MotionConfig } from 'framer-motion';
import Home from './page';
import LoginForm from './components/auth/LoginForm';
import SignupForm from './components/auth/SignupForm';
import PasswordResetForm from './components/auth/PasswordResetForm';
import VerifyEmail from './components/auth/VerifyEmail';
import LoginBridge from './login-bridge/page';
import { AuthProvider } from './components/auth/AuthProvider';
import AuthLayout from './components/layouts/AuthLayout';
import Privacy from './pages/Privacy';
import Terms from './pages/Terms';
import AcceptFoundingArtistInvitation from './pages/AcceptFoundingArtistInvitation';
import FieldRecorder from './pages/FieldRecorder';
import ArtistPassportPage from './pages/ArtistPassportPage';
import PassportResultPage from './pages/PassportResultPage';
import SectionShareRedirect from './pages/SectionShareRedirect';
import NowWhatShareRedirect from './pages/NowWhatShareRedirect';
import NotFound from './pages/NotFound';
import FoundersRecord from './pages/FoundersRecord';

const FounderRoutes = () => (
  <Routes>
    <Route path="/" element={<Home />} />
    <Route path="/accept-invitation" element={<AuthLayout><AcceptFoundingArtistInvitation /></AuthLayout>} />
    <Route path="/login" element={<AuthLayout><LoginForm /></AuthLayout>} />
    <Route path="/signup" element={<AuthLayout><SignupForm /></AuthLayout>} />
    <Route path="/reset-password" element={<AuthLayout><PasswordResetForm /></AuthLayout>} />
    <Route path="/verify-email" element={<AuthLayout><VerifyEmail /></AuthLayout>} />
    <Route path="/passport" element={<ArtistPassportPage />} />
    <Route path="/artist-passport" element={<ArtistPassportPage />} />
    <Route path="/passport/r/:code" element={<PassportResultPage />} />
    <Route path="/s/:section" element={<SectionShareRedirect />} />
    <Route path="/n/:hook" element={<NowWhatShareRedirect />} />
    <Route path="/login-bridge" element={<LoginBridge />} />
    <Route path="/privacy" element={<Privacy />} />
    <Route path="/terms" element={<Terms />} />
    <Route path="/founders" element={<FoundersRecord />} />
    <Route path="/record" element={<FieldRecorder />} />
    <Route path="*" element={<NotFound />} />
  </Routes>
);

const GeneralRoutes = () => (
  <Routes>
    <Route path="/" element={<Home founder={false} />} />
    <Route path="/accept-invitation" element={<AuthLayout><AcceptFoundingArtistInvitation /></AuthLayout>} />
    <Route path="/login" element={<AuthLayout><LoginForm /></AuthLayout>} />
    <Route path="/signup" element={<AuthLayout><SignupForm /></AuthLayout>} />
    <Route path="/reset-password" element={<AuthLayout><PasswordResetForm /></AuthLayout>} />
    <Route path="/verify-email" element={<AuthLayout><VerifyEmail /></AuthLayout>} />
    <Route path="/passport" element={<ArtistPassportPage />} />
    <Route path="/artist-passport" element={<ArtistPassportPage />} />
    <Route path="/passport/r/:code" element={<PassportResultPage />} />
    <Route path="/s/:section" element={<SectionShareRedirect />} />
    <Route path="/n/:hook" element={<NowWhatShareRedirect />} />
    <Route path="/login-bridge" element={<LoginBridge />} />
    <Route path="/privacy" element={<Privacy />} />
    <Route path="/terms" element={<Terms />} />
    <Route path="/founders" element={<FoundersRecord />} />
    <Route path="*" element={<NotFound />} />
  </Routes>
);

function App() {
  const isFounderEnv = import.meta.env.VITE_FOUNDER_MODE === 'true';
  const isFounderDomain = typeof window !== 'undefined' && window.location && window.location.hostname && window.location.hostname.startsWith('founder');
  const isLocalhost = typeof window !== 'undefined' && window.location && window.location.hostname && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
  const search = typeof window !== 'undefined' && window.location && typeof window.location.search === 'string'
    ? window.location.search
    : '';
  
  // Also check if they explicitly pass a query parameter like ?founder=true or ?thesis=true
  const hasQueryFlag = search.includes('founder=true') || search.includes('thesis=true');
  // Allow forcing the public marketing page anywhere (e.g. ?public=true on localhost).
  const forcePublic = search.includes('public=true');

  const isFounder = !forcePublic && (isFounderEnv || isFounderDomain || isLocalhost || hasQueryFlag);

  return (
    <AuthProvider>
      <MotionConfig reducedMotion="user">
        <BrowserRouter>
          <div className="app-container">
            {isFounder ? <FounderRoutes /> : <GeneralRoutes />}
          </div>
        </BrowserRouter>
      </MotionConfig>
    </AuthProvider>
  );
}

export default App;
