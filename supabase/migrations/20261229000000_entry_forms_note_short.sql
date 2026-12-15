-- Shorter Check-Mig qualifier: "recommended · airlines may ask · free".
update public.entry_forms set requirement_note = 'airlines may ask'
 where country_code = 'CO' and name = 'Check-Mig' and requirement_note = 'airlines may ask for it';
