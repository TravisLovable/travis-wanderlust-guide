import React, { useEffect, useState } from 'react';
import { BottomSheet } from '@/components/travis/native/BottomSheet';
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import PrivacyModal from '@/components/PrivacyModal';
import { checkEmail, sendErrorMessage } from '@/lib/emailCheck';
import TermsModal from '@/components/TermsModal';
import { parseUsPhone, unformatted, US_ONLY_MESSAGE } from '@/lib/usPhone';

interface AuthModalProps {
  isOpen: boolean;
  /** Kept for callers; the sheet always opens on the phone number now. */
  startOnPhone?: boolean;
  onClose: () => void;
}

const RESEND_COOLDOWN = 60; // seconds — respects the provider send rate limit (Supabase email / Twilio Verify SMS)
const CODE_LENGTH = 6; // matches the project's Supabase Auth OTP length (email + SMS)

// Phone sign-in is fixed to +1 (US / Canada) for now: Twilio is on a trial that
// only delivers to numbers pre-verified in its console. International support is a
// future improvement — non-US users sign in with email, still offered on the
// choice screen. A fixed prefix also keeps the value handed to Supabase
// unambiguously E.164.
const PHONE_COUNTRY = '+1';

type Step = 'email' | 'phone' | 'code';
type Channel = 'email' | 'phone';

// Passwordless OTP (6-digit code) sign-in, email or SMS.
//
// Replaces magic links, whose emailRedirectTo resolves to capacitor://localhost
// inside a native webview and dies. verifyOtp returns the session in-place — no
// redirect — and fires the same onAuthStateChange the magic link did, so the
// downstream session/onboarding chain (AuthContext, RequireOnboarding) is reused
// unchanged. On success we just close the modal; the route guard takes over.
//
// A phone sign-in additionally lets IdentityStep pre-fill its (required) phone
// field from the verified number on the auth user — see IdentityStep.tsx.
// Shown as a bottom sheet in the app's sheet style: "Sign in to Travis", the
// phone field right away, a white "Send code" button, "Use email instead".
const AuthModal = ({ isOpen, onClose }: AuthModalProps) => {
  const [step, setStep] = useState<Step>('phone');
  // Which channel drove the current 'code' screen — picks the verifyOtp type,
  // the resend call, and the "use a different …" copy.
  const [channel, setChannel] = useState<Channel>('phone');
  const [email, setEmail] = useState('');
  // What was typed or pasted. US numbers only during the beta: a non-US number
  // shows US_ONLY_MESSAGE and sends nothing (it used to be cut to 10 digits,
  // turning "+44 7700 900123" into someone else's US number).
  const [phoneInput, setPhoneInput] = useState('');
  const parsedPhone = parseUsPhone(phoneInput);
  const phone = parsedPhone.kind === 'us' || parsedPhone.kind === 'partial' ? parsedPhone.national : '';
  const phoneNonUs = parsedPhone.kind === 'non_us';
  const [code, setCode] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [resendIn, setResendIn] = useState(0);
  const [legal, setLegal] = useState<null | 'privacy' | 'terms'>(null);
  const { toast } = useToast();
  const { isDevBypassEnabled, signInAsDevUser } = useAuth();

  const emailCheck = checkEmail(email);
  const emailValid = !!email.trim() && email.includes('@'); // Send is tappable; a bad address gets a message
  // Shown under the email field: an incomplete address after Send, or a failed send.
  const [emailError, setEmailError] = useState<string | null>(null);
  const phoneValid = parsedPhone.kind === 'us';
  const phoneE164 = `${PHONE_COUNTRY}${phone}`;
  const codeDestination = channel === 'phone' ? `${PHONE_COUNTRY} ${phone}` : email;

  // Resend cooldown tick.
  useEffect(() => {
    if (resendIn <= 0) return;
    const id = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(id);
  }, [resendIn]);

  const PHONE_BLOCKED_MSG =
    'This number belongs to an account that signs in with email. Sign in with your email instead.';

  const requestOtp = () =>
    channel === 'email'
      ? supabase.auth.signInWithOtp({ email: email.trim() })
      : supabase.auth.signInWithOtp({ phone: phoneE164 });

  const sendCode = async () => {
    if (channel === 'email' ? !emailValid : !phoneValid) return;
    if (channel === 'email' && !emailCheck.ok) {
      setEmailError(emailCheck.message);
      return;
    }
    setEmailError(null);
    setIsSending(true);
    try {
      // A number on an email-login profile can't start a phone login: onboarding
      // numbers aren't verified, and a second profile on the same number would
      // stop Travis recognising its texts.
      if (channel === 'phone') {
        const { data: blocked } = await supabase.rpc('phone_signin_blocked', { p_phone: phoneE164 });
        if (blocked) {
          toast({ title: "Use email to sign in", description: PHONE_BLOCKED_MSG, variant: 'destructive' });
          setIsSending(false);
          return;
        }
      }
      // Email: no emailRedirectTo — the message carries a {{ .Token }} code, not a
      // link. Phone: Supabase relays to Twilio Verify, which sends the SMS.
      const { error } = await requestOtp();
      if (error) throw error;
      setStep('code');
      setCode('');
      setResendIn(RESEND_COOLDOWN);
    } catch (error: any) {
      if (channel === 'email') setEmailError(sendErrorMessage(error, email));
      else {
        toast({
          title: 'Something went wrong',
          description: error.message,
          variant: 'destructive',
        });
      }
    }
    setIsSending(false);
  };

  const resendCode = async () => {
    if (resendIn > 0 || isSending) return;
    setIsSending(true);
    try {
      const { error } = await requestOtp();
      if (error) throw error;
      setCode('');
      setResendIn(RESEND_COOLDOWN);
      toast({ title: 'New code sent', description: `Check ${codeDestination} for a fresh code.` });
    } catch (error: any) {
      toast({
        title: 'Could not resend code',
        description: error.message,
        variant: 'destructive',
      });
    }
    setIsSending(false);
  };

  const verifyCode = async (value: string = code) => {
    if (value.length !== CODE_LENGTH || isVerifying) return;
    setIsVerifying(true);
    try {
      const { error } =
        channel === 'email'
          ? await supabase.auth.verifyOtp({ email: email.trim(), token: value, type: 'email' })
          : await supabase.auth.verifyOtp({ phone: phoneE164, token: value, type: 'sms' });
      if (error) throw error;
      // No texting opt-in here: tapping Monitor this trip is the opt-in (it
      // opens the pre-filled text; sending it turns monitoring on).
      // Session is set + onAuthStateChange fires; close and let the route guard
      // (RequireOnboarding / needsOnboarding) take it from here.
      handleClose();
    } catch (error: any) {
      setCode('');
      toast({
        title: 'Invalid or expired code',
        description: error.message ?? 'Check the code and try again, or resend.',
        variant: 'destructive',
      });
    }
    setIsVerifying(false);
  };

  const handleClose = () => {
    onClose();
    // Reset after the close animation so the next open starts clean.
    setTimeout(() => {
      setStep('phone');
      setChannel('phone');
      setEmail('');
      setEmailError(null);
      setPhoneInput('');
      setCode('');
      setIsSending(false);
      setIsVerifying(false);
      setResendIn(0);
    }, 200);
  };

  const go = (c: Channel) => {
    setChannel(c);
    setStep(c);
    setCode('');
  };

  return (
    <>
      <BottomSheet
        open={isOpen}
        onOpenChange={(o) => !o && handleClose()}
        title={step === 'code' ? 'Enter your code' : 'Sign in to Travis'}
      >
        <div className="font-travis" style={{ paddingTop: 8 }}>
          {step === 'phone' && (
            <>
              <div className="flex items-center gap-2" style={fieldBox}>
                <span style={{ fontSize: 16, color: 'var(--ink-3)' }}>{PHONE_COUNTRY}</span>
                <input
                  id="auth-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel-national"
                  aria-label="Phone number"
                  aria-invalid={phoneNonUs || undefined}
                  aria-describedby={phoneNonUs ? 'auth-phone-us-only' : undefined}
                  value={phoneNonUs ? unformatted(phoneInput) : formatNational(phone)}
                  onChange={(e) => setPhoneInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && sendCode()}
                  placeholder="(555) 123-4567"
                  autoFocus
                  className="font-travis"
                  style={bareInput}
                />
              </div>
              {phoneNonUs && (
                <p id="auth-phone-us-only" role="alert" style={{ margin: '10px 2px 0', fontSize: 13, lineHeight: 1.45, color: 'var(--signal-warn)' }}>
                  {US_ONLY_MESSAGE} Sign in with your email instead.
                </p>
              )}
              <PrimaryButton onClick={sendCode} disabled={isSending || !phoneValid}>
                {isSending ? 'Sending…' : 'Send code'}
              </PrimaryButton>
              <TextLink onClick={() => go('email')}>Use email instead</TextLink>
              {isDevBypassEnabled && <TextLink onClick={() => signInAsDevUser()}>Dev: sign in without a code</TextLink>}
            </>
          )}

          {step === 'email' && (
            <>
              <div style={fieldBox}>
                <input
                  id="auth-email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  aria-label="Email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setEmailError(null);
                  }}
                  onKeyDown={(e) => e.key === 'Enter' && sendCode()}
                  placeholder="you@example.com"
                  autoFocus
                  className="font-travis"
                  style={bareInput}
                />
              </div>
              {emailError && (
                <p role="alert" className="font-travis" style={{ fontSize: 13, color: 'var(--signal-warn)', margin: '-4px 0 10px', lineHeight: 1.45 }}>
                  {emailError}
                </p>
              )}
              {emailCheck.suggestion && (
                <button
                  type="button"
                  onClick={() => {
                    setEmail(emailCheck.suggestion!);
                    setEmailError(null);
                  }}
                  className="font-travis cursor-pointer border-0 bg-transparent text-left"
                  style={{ fontSize: 13.5, color: 'var(--ink-2)', padding: 0, margin: '-4px 0 12px' }}
                >
                  Did you mean <span style={{ color: 'var(--ink)', textDecoration: 'underline' }}>{emailCheck.suggestion}</span>?
                </button>
              )}
              <PrimaryButton onClick={sendCode} disabled={isSending || !emailValid}>
                {isSending ? 'Sending…' : 'Send code'}
              </PrimaryButton>
              <TextLink onClick={() => go('phone')}>Use phone instead</TextLink>
            </>
          )}

          {step === 'code' && (
            <>
              <p style={{ fontSize: 13.5, color: 'var(--ink-3)', margin: '0 0 14px' }}>
                Sent to <span style={{ color: 'var(--ink)' }}>{codeDestination}</span>
              </p>
              <div className="flex justify-center">
                <InputOTP
                  maxLength={CODE_LENGTH}
                  value={code}
                  onChange={setCode}
                  onComplete={(value) => verifyCode(value)}
                  autoComplete="one-time-code"
                  autoFocus
                  disabled={isVerifying}
                >
                  <InputOTPGroup>
                    {Array.from({ length: CODE_LENGTH }, (_, i) => (
                      <InputOTPSlot key={i} index={i} />
                    ))}
                  </InputOTPGroup>
                </InputOTP>
              </div>
              <PrimaryButton onClick={() => verifyCode()} disabled={isVerifying || code.length !== CODE_LENGTH}>
                {isVerifying ? 'Verifying…' : 'Verify'}
              </PrimaryButton>
              <div className="flex items-center justify-between" style={{ marginTop: 12 }}>
                <TextLink inline onClick={() => go(channel)}>
                  {channel === 'phone' ? 'Use a different number' : 'Use a different email'}
                </TextLink>
                <TextLink inline onClick={resendCode} disabled={resendIn > 0 || isSending}>
                  {resendIn > 0 ? `Resend in ${resendIn}s` : 'Resend code'}
                </TextLink>
              </div>
            </>
          )}

          <p className="text-center" style={{ fontSize: 11.5, color: 'var(--ink-4)', margin: '22px 0 0', lineHeight: 1.5 }}>
            By continuing, you agree to the{' '}
            <button type="button" onClick={() => setLegal('terms')} style={legalLink}>
              Terms
            </button>{' '}
            and{' '}
            <button type="button" onClick={() => setLegal('privacy')} style={legalLink}>
              Privacy Policy
            </button>
            .
          </p>
        </div>
      </BottomSheet>

      <PrivacyModal isOpen={legal === 'privacy'} onClose={() => setLegal(null)} />
      <TermsModal isOpen={legal === 'terms'} onClose={() => setLegal(null)} />
    </>
  );
};

const fieldBox: React.CSSProperties = {
  border: '1px solid var(--hair-strong)',
  borderRadius: 10,
  background: 'var(--bg-inset)',
  padding: '0 14px',
  height: 52,
  display: 'flex',
  alignItems: 'center',
};

const bareInput: React.CSSProperties = {
  flex: 1,
  minWidth: 0,
  background: 'transparent',
  border: 0,
  outline: 'none',
  padding: 0,
  color: 'var(--ink)',
  fontSize: 16, // < 16px makes iOS zoom
};

const legalLink: React.CSSProperties = {
  background: 'transparent',
  border: 0,
  padding: 0,
  color: 'var(--ink-2)',
  textDecoration: 'underline',
  textUnderlineOffset: 2,
  cursor: 'pointer',
  font: 'inherit',
};

function PrimaryButton({ children, onClick, disabled }: { children: React.ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="w-full font-travis cursor-pointer border-0 disabled:cursor-default"
      style={{
        marginTop: 14,
        height: 48,
        borderRadius: 10,
        fontSize: 15,
        fontWeight: 600,
        background: '#fff',
        color: '#0b0b0c',
        opacity: disabled ? 0.4 : 1,
        transition: 'opacity 120ms ease',
      }}
    >
      {children}
    </button>
  );
}

function TextLink({
  children,
  onClick,
  disabled,
  inline,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  inline?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`font-travis bg-transparent border-0 p-0 cursor-pointer disabled:cursor-default disabled:opacity-60 ${inline ? '' : 'block mx-auto'}`}
      style={{ marginTop: inline ? 0 : 14, fontSize: 13, color: 'var(--ink-2)', textDecoration: 'underline', textUnderlineOffset: 3 }}
    >
      {children}
    </button>
  );
}

function formatNational(d: string): string {
  if (d.length <= 3) return d;
  if (d.length <= 6) return `(${d.slice(0, 3)}) ${d.slice(3)}`;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6, 10)}`;
}

export default AuthModal;
