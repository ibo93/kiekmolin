-- "ICH KOMME" (24.12.2026).
--
-- Am Tag vor dem Tisch fragt die Erinnerungs-Mail: bleibt es dabei? Tippt der
-- Gast auf "Ich komme", steht hier die Uhrzeit. Leer = noch keine Antwort.
-- Der Tisch bleibt ohne Antwort reserviert.
--
-- Solange dieses Skript nicht lief, geht die Erinnerung trotzdem raus -- nur
-- ohne den Knopf "Ich komme" (reservation-reminder.js merkt das selbst).
--
-- Mehrfach ausfuehrbar.

alter table public.reservations add column if not exists guest_confirmed_at timestamptz;
-- gibt es schon; hier nur, damit der Trigger unten nie ins Leere greift
alter table public.reservations add column if not exists reminder_email_sent_at timestamptz;

-- Verschiebt der Wirt den Tisch, gilt die alte Zusage nicht mehr: der Gast hat
-- zu einer anderen Zeit "Ich komme" gesagt. Beides leer -> neue Erinnerung.
create or replace function public.kmi_res_zusage_zurueck() returns trigger
language plpgsql as $$
begin
    if new.reservation_date is distinct from old.reservation_date
       or new.reservation_time is distinct from old.reservation_time then
        new.guest_confirmed_at := null;
        new.reminder_email_sent_at := null;
    end if;
    return new;
end $$;

drop trigger if exists kmi_res_zusage_zurueck on public.reservations;
create trigger kmi_res_zusage_zurueck
    before update of reservation_date, reservation_time on public.reservations
    for each row execute function public.kmi_res_zusage_zurueck();

-- Die Schnittstelle soll die neue Spalte sofort kennen.
notify pgrst, 'reload schema';

-- PRUEFEN: eine Zeile "guest_confirmed_at".
select column_name from information_schema.columns
 where table_schema = 'public' and table_name = 'reservations' and column_name = 'guest_confirmed_at';
