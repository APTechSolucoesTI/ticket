set local lock_timeout = '5s';
lock table apticket_finance_private.nfse_emissoes in access exclusive mode;

do $$
begin
  if exists (select from apticket_finance_private.nfse_emissoes) then
    raise exception using errcode = '55000', message = 'nfse_emissoes_rollback_would_discard_data';
  end if;
end;
$$;

drop function apticket.reservar_emissao_nfse(uuid, uuid, uuid, text, text);
drop function apticket.registrar_retorno_nfse(uuid, text, text, text, text, text);
drop table apticket_finance_private.nfse_emissoes;

notify pgrst, 'reload schema';
