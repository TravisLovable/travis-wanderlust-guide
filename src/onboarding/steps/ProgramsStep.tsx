// Travel programs (optional): Global Entry, TSA PreCheck, CLEAR, NEXUS,
// each with an optional expiry month. Stored in users.travel_programs.

import { useOnboarding } from '@/onboarding/OnboardingProvider';
import { TravelProgramsField } from '@/components/travis/TravelProgramsField';

export default function ProgramsStep() {
  const { data, patch } = useOnboarding();
  return (
    <div style={{ maxWidth: 460 }}>
      <TravelProgramsField value={data.travelPrograms ?? {}} onChange={(v) => patch({ travelPrograms: v })} />
    </div>
  );
}
