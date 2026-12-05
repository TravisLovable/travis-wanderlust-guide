-- Texting assistant phase 2: record which data tools the assistant called for
-- each reply, e.g. [{"name":"get_weather","input":{...},"ok":true,"ms":812}].
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS tools jsonb NULL;
COMMENT ON COLUMN public.messages.tools IS
  'Outbound chat replies: tools called to build the reply (name, input, ok, ms). NULL when none.';
