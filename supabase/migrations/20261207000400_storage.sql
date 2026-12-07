-- =============================================================================
-- Migração 0400 — Supabase Storage: buckets privados e políticas.
--
--   importacoes   PDF consolidado e planilhas. Somente RH (importacoes.gerenciar).
--   contracheques Documentos individuais. NENHUMA política para clientes:
--                 o acesso é feito apenas por URL assinada de curta duração,
--                 emitida pela Edge Function "documento-url" após checar a
--                 posse via RLS e registrar o acesso.
--   anexos        Anexos das solicitações: {solicitacao_id}/{c|rh|interno}/{uuid}-{nome}
-- =============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('importacoes', 'importacoes', false, 104857600,
   array['application/pdf', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']),
  ('contracheques', 'contracheques', false, 10485760, array['application/pdf']),
  ('anexos', 'anexos', false, 10485760,
   array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Converte o primeiro segmento do caminho em uuid sem lançar erro.
create or replace function public.uuid_seguro(p text)
returns uuid
language plpgsql
immutable
set search_path = ''
as $$
begin
  return p::uuid;
exception when others then
  return null;
end;
$$;
grant execute on function public.uuid_seguro(text) to authenticated;

create or replace function public.pode_enviar_anexo(p_nome text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_partes text[] := string_to_array(p_nome, '/');
  v_sol uuid;
begin
  if array_length(v_partes, 1) <> 3 then
    return false;
  end if;
  v_sol := public.uuid_seguro(v_partes[1]);
  if v_sol is null then
    return false;
  end if;
  if v_partes[2] = 'c' then
    return public.minha_solicitacao(v_sol)
       and exists (select 1 from public.solicitacoes where id = v_sol and status <> 'finalizada');
  elsif v_partes[2] in ('rh', 'interno') then
    return public.tem_permissao('solicitacoes.responder')
       and exists (select 1 from public.solicitacoes where id = v_sol);
  end if;
  return false;
end;
$$;

create or replace function public.pode_ler_anexo(p_nome text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.anexos a
     where a.storage_path = p_nome
       and ((not a.interno and public.minha_solicitacao(a.solicitacao_id))
            or public.tem_permissao('solicitacoes.ler'))
  )
$$;
grant execute on function public.pode_enviar_anexo(text) to authenticated;
grant execute on function public.pode_ler_anexo(text) to authenticated;

drop policy if exists "a3p importacoes envio" on storage.objects;
drop policy if exists "a3p importacoes leitura" on storage.objects;
drop policy if exists "a3p anexos envio" on storage.objects;
drop policy if exists "a3p anexos leitura" on storage.objects;

create policy "a3p importacoes envio" on storage.objects for insert to authenticated
  with check (bucket_id = 'importacoes' and public.tem_permissao('importacoes.gerenciar'));
create policy "a3p importacoes leitura" on storage.objects for select to authenticated
  using (bucket_id = 'importacoes' and public.tem_permissao('importacoes.gerenciar'));

create policy "a3p anexos envio" on storage.objects for insert to authenticated
  with check (bucket_id = 'anexos' and public.pode_enviar_anexo(name));
create policy "a3p anexos leitura" on storage.objects for select to authenticated
  using (bucket_id = 'anexos' and public.pode_ler_anexo(name));
-- Sem políticas de UPDATE/DELETE: arquivos enviados são imutáveis para clientes.
