-- Gelo de Sabor — RLS: só usuários autenticados (Supabase Auth) acessam.
-- Rodar no SQL Editor DEPOIS de: (1) criar os 3 usuários no dashboard
-- (pedro@, gustavo@ e rafael@gelo-de-sabor.com.br) e (2) o frontend
-- com login via Auth estar no ar e testado. Ver README, seção Segurança.
alter table public.flavors   enable row level security;
alter table public.movements enable row level security;
alter table public.settings  enable row level security;

revoke all on public.flavors, public.movements, public.settings from anon;
grant select, insert, update, delete
  on public.flavors, public.movements, public.settings to authenticated;

drop policy if exists "equipe autenticada" on public.flavors;
drop policy if exists "equipe autenticada" on public.movements;
drop policy if exists "equipe autenticada" on public.settings;

create policy "equipe autenticada" on public.flavors
  for all to authenticated using (true) with check (true);
create policy "equipe autenticada" on public.movements
  for all to authenticated using (true) with check (true);
create policy "equipe autenticada" on public.settings
  for all to authenticated using (true) with check (true);

-- Rollback (volta ao estado anterior, sem RLS):
-- alter table public.flavors   disable row level security;
-- alter table public.movements disable row level security;
-- alter table public.settings  disable row level security;
