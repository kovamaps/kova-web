-- Run only on a disposable local Supabase test database with the ETA schema present.
-- Requires a test administrator able to SET ROLE. Every fixture is rolled back.
begin;
do $test$
declare
  owner uuid := gen_random_uuid();
  stranger uuid := gen_random_uuid();
  link jsonb;
  response jsonb;
  handle uuid;
  secret text;
begin
  insert into auth.users(id) values (owner), (stranger);
  perform set_config('request.jwt.claim.sub', owner::text, true);
  set local role authenticated;
  link := public.create_eta(now() + interval '30 minutes');
  handle := (link->>'id')::uuid;
  secret := link->>'token';
  if handle is null or secret is null or secret !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid owner response';
  end if;
  begin
    perform public.read_eta(secret);
    raise exception 'Signed-in role unexpectedly allowed anonymous RPC';
  exception when insufficient_privilege then null; end;
  begin
    perform 1 from public.eta_shares;
    raise exception 'Authenticated direct access';
  exception when insufficient_privilege then null; end;
  begin
    perform public.update_eta(handle, now() + interval '20 minutes');
    raise exception 'Immediate refresh bypassed cooldown';
  exception when sqlstate 'PT429' then null; end;

  reset role;
  update public.eta_shares set updated_at = now() - interval '30 seconds' where id = handle;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', stranger::text, true);
  if public.update_eta(handle, now() + interval '20 minutes') is distinct from false
     or public.update_eta(handle, null) is distinct from false then
    raise exception 'Cross-account write';
  end if;
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);
  set local role anon;
  begin
    perform public.create_eta(now() + interval '10 minutes');
    raise exception 'Anonymous create';
  exception when insufficient_privilege then null; end;
  begin
    perform public.update_eta(handle, null);
    raise exception 'Anonymous stop';
  exception when insufficient_privilege then null; end;
  begin
    perform 1 from public.eta_shares;
    raise exception 'Anonymous direct access';
  exception when insufficient_privilege then null; end;
  response := public.read_eta(secret);
  if response->>'state' is distinct from 'live'
     or response - array['state','arrival_at','updated_at','expires_at','server_at'] <> '{}'::jsonb
     or public.read_eta(repeat('0',64)) is distinct from '{"state":"invalid"}'::jsonb then
    raise exception 'Viewer response violated privacy contract';
  end if;

  reset role;
  update public.eta_shares set updated_at = now() - interval '3 minutes' where id = handle;
  perform set_config('request.jwt.claim.sub', owner::text, true);
  set local role authenticated;
  if public.update_eta(handle, now() + interval '20 minutes') is distinct from true then
    raise exception 'Valid refresh rejected';
  end if;
  if public.update_eta(handle, null) is distinct from true then
    raise exception 'Immediate stop rejected';
  end if;
  if public.update_eta(handle, now() + interval '25 minutes') is distinct from false then
    raise exception 'Stopped link reopened';
  end if;
  reset role;
  set local role anon;
  if public.read_eta(secret) is distinct from '{"state":"stopped"}'::jsonb then
    raise exception 'Stopped link disclosed estimate';
  end if;
  reset role;
  -- Simulate expiry independently of the stopped state.
  update public.eta_shares set stopped = false, expires_at = now() where id = handle;
  set local role authenticated;
  if public.update_eta(handle, null) is distinct from false
     or public.update_eta(handle, now() + interval '1 minute') is distinct from false then
    raise exception 'Expired link was writable';
  end if;
  reset role;
  set local role anon;
  if public.read_eta(secret) is distinct from '{"state":"expired"}'::jsonb then
    raise exception 'Expired link disclosed estimate';
  end if;
end;
$test$;
rollback;
