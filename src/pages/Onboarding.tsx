// Step 7 — /onboarding route.
//
// Access rules (no redirect loops):
//   - not authenticated            -> bounce to / (sign-in lives there)
//   - authenticated, already done  -> bounce to / (RequireOnboarding lets / through)
//   - authenticated, needs it      -> render the wizard
//
// Screens 1–4 are forms; 5 (Complete) is a terminal recap that owns its own
// ENTER TRAVIS action and renders no Back/Continue footer.

import type { CSSProperties, ComponentType } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import {
  OnboardingProvider,
  useOnboarding,
  type OnboardingData,
} from '@/onboarding/OnboardingProvider';
import { OnboardingLayout } from '@/onboarding/OnboardingLayout';
import { STEPS, FIRST_WIZARD_INDEX } from '@/onboarding/steps';
import IdentityStep from '@/onboarding/steps/IdentityStep';
import PassportStep from '@/onboarding/steps/PassportStep';
import AirlineStep from '@/onboarding/steps/AirlineStep';
import ProgramsStep from '@/onboarding/steps/ProgramsStep';
import LegalStep from '@/onboarding/steps/LegalStep';
import CompleteStep from '@/onboarding/steps/CompleteStep';

// Real content screens. Step 08 (complete) is handled separately below — it has
// no standard footer — so it is intentionally absent from this map.
const STEP_BODY: Record<string, ComponentType> = {
  identity: IdentityStep,
  passport: PassportStep,
  programs: ProgramsStep,
  airline: AirlineStep,
  legal: LegalStep,
};

// Heading chrome per real step: bold clause + a muted continuation, matching
// the rail's "Travis works better when it knows you." treatment.
const STEP_COPY: Record<string, { strong: string; muted: string; sub: string }> = {
  identity: {
    strong: 'The basics,',
    muted: 'first.',
    sub: 'Your name, phone, and primary departure city.',
  },
  passport: {
    strong: 'Which passport',
    muted: 'do you carry?',
    sub: 'This determines every visa, entry, and border rule Travis checks for you.',
  },
  programs: {
    strong: 'Any travel',
    muted: 'programs?',
    sub: 'Global Entry, TSA PreCheck, CLEAR, NEXUS or Mobile Passport Control. Optional, and no member numbers.',
  },
  airline: {
    strong: 'Who do',
    muted: 'you fly?',
    sub: 'Pick carriers and Travis tracks their lounge access and alerts relevant to your trip.',
  },
  legal: {
    strong: 'How Travis',
    muted: 'actually works.',
    sub: "Privacy Policy, Terms of Service, and how you'll hear from us.",
  },
};

/** Whether the current step's required fields are filled (gates Continue). */
function isStepComplete(stepId: string, data: OnboardingData): boolean {
  if (stepId === 'identity') {
    return Boolean(
      data.firstName?.trim() &&
      data.lastName?.trim() &&
      (data.phone?.trim().length ?? 0) >= 7 &&
      !data.phoneInUse &&
      data.phoneCountryCode?.trim() &&
      data.homeCity?.trim() &&
      data.homeCitySelected !== false, // undefined (pre-existing draft) is fine; only explicit false blocks
    );
  }
  if (stepId === 'passport') return Boolean(data.passportCountry);
  if (stepId === 'legal') return Boolean(data.agreedToTerms);
  // Airline is optional; complete has its own CTA, not Continue.
  return true;
}

function btn(primary: boolean, disabled = false): CSSProperties {
  return {
    background: disabled ? 'oklch(1 0 0 / 0.12)' : primary ? 'var(--ink)' : 'transparent',
    color: disabled ? 'var(--ink-3)' : primary ? 'var(--bg)' : 'var(--ink-2)',
    border: primary ? 0 : '1px solid var(--hair-strong)',
    padding: '13px 24px',
    borderRadius: 6,
    fontSize: 12,
    letterSpacing: '0.08em',
    fontWeight: 500,
    cursor: disabled ? 'not-allowed' : 'pointer',
  };
}

function Wizard() {
  const { stepIdx, data, next, back } = useOnboarding();
  const step = STEPS[stepIdx];
  const isFirst = stepIdx === FIRST_WIZARD_INDEX;
  const isComplete = step.id === 'complete';

  const Body = STEP_BODY[step.id];
  const copy = STEP_COPY[step.id];
  const canContinue = isStepComplete(step.id, data);

  return (
    <OnboardingLayout>
      <div>
        {isComplete ? (
          // Terminal screen: owns its heading + ENTER TRAVIS CTA, no footer.
          <CompleteStep />
        ) : (
          Body &&
          copy && (
            <>
              <h2 className="font-travis" style={{ fontSize: 'clamp(34px, 5vw, 56px)', fontWeight: 600, letterSpacing: '-0.025em', lineHeight: 1.05, margin: '0 0 18px' }}>
                {copy.strong}{' '}
                <span style={{ fontWeight: 400, color: 'var(--ink-3)' }}>{copy.muted}</span>
              </h2>
              <p style={{ fontSize: 15, color: 'var(--ink-3)', lineHeight: 1.5, maxWidth: 560, margin: '0 0 38px' }}>
                {copy.sub}
              </p>
              <Body />
            </>
          )
        )}

        {!isComplete && (
          <div
            className="flex justify-between items-center"
            style={{ marginTop: 48, paddingTop: 24, borderTop: '1px solid var(--hair)' }}
          >
            <div>
              {!isFirst && (
                <button className="font-travis-mono" style={btn(false)} onClick={back}>
                  ← BACK
                </button>
              )}
            </div>
            <button
              className="font-travis-mono"
              style={btn(true, !canContinue)}
              disabled={!canContinue}
              onClick={() => canContinue && next()}
            >
              CONTINUE →
            </button>
          </div>
        )}
      </div>
    </OnboardingLayout>
  );
}

export default function Onboarding() {
  const { loading, isAuthenticated, profileLoaded, needsOnboarding } = useAuth();

  if (loading || (isAuthenticated && !profileLoaded)) return null;
  if (!isAuthenticated) return <Navigate to="/" replace />;
  if (!needsOnboarding) return <Navigate to="/" replace />;

  return (
    <OnboardingProvider>
      <Wizard />
    </OnboardingProvider>
  );
}
