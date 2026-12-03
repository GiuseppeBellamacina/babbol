-- Posta con premi speciali (monete, carte, messaggio). Un premio resta qui finché non viene accettato: all'accettazione la riga si elimina.
-- Per mandare un premio (dal SQL editor del dashboard):
--   insert into public.rewards_mail (user_id, title, message, coins, animal_id)
--   values ('<uuid utente>', 'Titolo', 'Messaggio, anche con emoji', 50, null);   -- animal_id = id di una creatura (www/js/data/animals.js), facoltativo
create table public.rewards_mail (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  title      text not null check (char_length(title) between 1 and 80),
  message    text not null default '' check (char_length(message) <= 500),
  coins      int  not null default 0 check (coins between 0 and 1000),
  animal_id  text,
  created_at timestamptz not null default now(),
  check (coins > 0 or animal_id is not null)
);
create index rewards_mail_user on public.rewards_mail (user_id);
alter table public.rewards_mail enable row level security;   -- nessuna policy: gli utenti non leggono né scrivono direttamente
revoke all on public.rewards_mail from public, anon, authenticated;

create function public.get_mail() returns jsonb
language sql security definer set search_path = '' stable as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'title', title, 'message', message, 'coins', coins, 'animal', animal_id, 'at', created_at)
                            order by created_at), '[]'::jsonb)
  from public.rewards_mail where user_id = auth.uid();
$$;

-- elimina il premio (solo il proprio) e lo restituisce; già eliminato = null
create function public.claim_mail(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.rewards_mail;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  delete from public.rewards_mail where id = p_id and user_id = auth.uid() returning * into r;
  if r.id is null then return null; end if;
  return jsonb_build_object('id', r.id, 'coins', r.coins, 'animal', r.animal_id);
end $$;

revoke execute on function public.get_mail() from public, anon;
revoke execute on function public.claim_mail(uuid) from public, anon;
grant execute on function public.get_mail() to authenticated;
grant execute on function public.claim_mail(uuid) to authenticated;
