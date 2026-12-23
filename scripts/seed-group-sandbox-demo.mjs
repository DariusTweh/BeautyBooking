import { randomUUID } from "node:crypto";
import { Client } from "pg";

if (process.env.NODE_ENV !== "test") {
  try { process.loadEnvFile(".env.local"); } catch { /* explicit env may already be set */ }
}
const url=process.env.PASS_A_TEST_DB_URL;
if (!url || !["127.0.0.1","[::1]"].includes(new URL(url).hostname)) throw new Error("Use local Supabase only.");
const email=process.argv[2];
const split=process.argv[3]==="--split";
if (!email?.endsWith("@example.test")) throw new Error("Pass a confirmed local @example.test organizer email.");
const db=new Client({connectionString:url});
await db.connect();
try {
  await db.query("begin");
  const {rows:[fixture]}=await db.query(`select b.slug,b.owner_id,s.id service,u.id organizer
    from stripe_sandbox.sellers seller join public.businesses b on b.id=seller.business_id
    join public.services s on s.business_id=b.id and s.active
    cross join auth.users u where u.email=$1 and u.email_confirmed_at is not null
    order by b.created_at,s.name limit 1`,[email]);
  if (!fixture) throw new Error("No enrolled local test business or confirmed organizer exists.");
  const day=(await db.query("select to_char((now() at time zone 'UTC')::date+$1::integer,'YYYY-MM-DD') as day",[split?7:6])).rows[0].day;
  const start=`${day}T10:00`, title=`${split?"Split sandbox wedding":"Sandbox wedding"} ${day}`;
  const existing=(await db.query("select id from group_ops.events where organizer_id=$1 and title=$2 and status in ('requested','confirmed') order by created_at desc limit 1",[fixture.organizer,title])).rows[0];
  if (existing) {await db.query("commit");console.log(JSON.stringify({event:existing.id,existing:true}));process.exit(0);}
  async function actor(user) {
    await db.query("reset role");
    await db.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:user})]);
    await db.query("set local role authenticated");
  }
  const write=async(kind,payload)=>(await db.query("select public.group_write($1,$2) as result",[kind,{operation:randomUUID(),...payload}])).rows[0].result;
  await actor(fixture.organizer);
  const {id:event}=await write("create",{slug:fixture.slug,private:false,title,occasion:"wedding",start,
    ready:`${day}T17:00`,guests:Array.from({length:6},(_,i)=>({name:`Wedding guest ${i+1}`,service:fixture.service,intake:""}))});
  await actor(fixture.owner_id);
  const view=(await db.query("select public.group_read('event',$1,false) as result",[event])).rows[0].result;
  await write("offer",{id:event,revision:view.revision,start,terms:"Stripe sandbox rehearsal. Each guest's $50 deposit credits their $150 service.",
    items:view.guests.map(g=>({guest:g.id,duration:50,buffer:10,labor:15000,materials:0,prep:""}))});
  await db.query("commit");
  console.log(JSON.stringify({event,quoteOffered:true,organizer:email,slug:fixture.slug}));
} catch(error) {await db.query("rollback");throw error;}
finally {await db.end();}
