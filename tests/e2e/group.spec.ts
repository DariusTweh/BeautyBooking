import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { addDays, localDate } from "../../src/lib/booking-format";
import { confirmEmail, signUp } from "./auth";

async function confirm(page: Page, request: APIRequestContext, email: string) {
  await signUp(page,email);
  await page.goto(await confirmEmail(request,email));
  await expect(page).toHaveURL("/account");
}

async function seedProfessional(email: string, slug: string) {
  const connectionString = process.env.PASS_A_TEST_DB_URL;
  if (!connectionString || new URL(connectionString).hostname !== "127.0.0.1") throw new Error("The fixture needs local Supabase.");
  const db=new Client({connectionString});
  await db.connect();
  try {
    await db.query("begin");
    const {rows:[business]}=await db.query<{id:string}>(`
      insert into public.businesses(owner_id,slug,name,professional_name,city,region,timezone,visibility,status)
      select id,$2,'Event Studio','Fixture Stylist','Des Moines','IA','UTC','public','published'
      from auth.users where email=$1 returning id`,[email,slug]);
    await db.query(`insert into public.services(business_id,name,duration_minutes,labor_cents,buffer_minutes)
      values($1,'Beauty style',45,15000,15),($1,'Event makeup',50,12000,10)`,[business.id]);
    await db.query(`insert into public.availability_rules(business_id,weekday,opens,closes)
      select $1,w,480,1200 from generate_series(0,6) w`,[business.id]);
    await db.query(`insert into stripe_sandbox.sellers(business_id,account_id,standard_after)
      values($1,$2,now())`,[business.id,`acct_E2${slug.replaceAll("-","")}`]);
    await db.query("commit");
  } finally {await db.end();}
}

test("organizer, stylist and invited guest share a sequential group agreement without sharing other guests’ details", async ({browser,page:organizer,request},info)=>{
  test.setTimeout(90000);
  const suffix=randomUUID().slice(0,8), slug=`event-studio-${suffix}`;
  const stylistEmail=`e1-stylist-${suffix}@example.test`, guestEmail=`e1-guest-${suffix}@example.test`;
  const day=addDays(localDate(new Date(),"UTC"),4);
  const stylistContext=await browser.newContext();
  const guestContext=await browser.newContext({viewport:{width:390,height:844}});
  const stylist=await stylistContext.newPage(), guest=await guestContext.newPage();
  try {
    await confirm(stylist,request,stylistEmail);
    await seedProfessional(stylistEmail,slug);
    await confirm(organizer,request,`e1-organizer-${suffix}@example.test`);
    await confirm(guest,request,guestEmail);
    await organizer.goto(`/book/${slug}`);
    await organizer.getByRole("link",{name:"Request a group booking"}).click();
    await organizer.getByLabel("Event name").fill("Wedding morning");
    await organizer.getByLabel("Event start",{exact:true}).fill(`${day}T10:00`);
    await organizer.getByLabel("Ready by (optional)").fill(`${day}T14:00`);
    await organizer.getByLabel("Guest 1 name").fill("Alex");
    await organizer.getByLabel("Guest 1 service").selectOption({label:"Beauty style · $150.00 · 45 min"});
    await organizer.getByLabel("Guest 2 name").fill("Jordan");
    await organizer.getByLabel("Guest 2 service").selectOption({label:"Event makeup · $120.00 · 50 min"});
    await organizer.getByLabel("Guest 2 intake notes (optional)").fill("Jordan’s private booking request note");
    await organizer.getByRole("button",{name:"Send group request"}).click();
    await expect(organizer).toHaveURL(/\/groups\/[0-9a-f-]+$/);
    const eventPath=new URL(organizer.url()).pathname;
    expect(await guest.request.get(eventPath).then(response=>response.status())).toBe(404);

    await stylist.goto("/pro/groups");
    await stylist.getByRole("link",{name:"Wedding morning"}).click();
    const quote=stylist.getByRole("heading",{name:"Quote this group"}).locator("..");
    await quote.getByRole("button",{name:"Send group quote"}).click();
    await expect(stylist.getByRole("heading",{name:"Quote awaiting acceptance"})).toBeVisible();
    await organizer.reload();
    const offer=organizer.getByRole("heading",{name:"Quote awaiting acceptance"}).locator("..");
    await expect(offer.getByText("Total $282.99")).toBeVisible();
    await expect(offer.getByText("One proposed group protection fee $12.99")).toBeVisible();
    await expect(offer.getByText("Group cancellation rule:",{exact:false})).toBeVisible();
    await offer.getByRole("button",{name:"Accept group quote"}).click();
    await expect(organizer.getByRole("heading",{name:"Accepted agreement"})).toBeVisible();
    await expect(organizer.getByText("Provisional, awaiting deposits")).toBeVisible();
    await expect(organizer.getByText("Accepted cancellation rule: full deposit and protection fee refund",{exact:false})).toBeVisible();
    await expect(organizer.getByRole("heading",{name:"Group payments · Stripe sandbox"}).locator("..").getByText("One group protection fee $12.99",{exact:false})).toBeVisible();

    const roster=organizer.getByRole("heading",{name:"Requested participants"}).locator("..");
    const alex=roster.getByText("Alex · Beauty style",{exact:true}).locator("..");
    await alex.getByText("Invite this guest",{exact:true}).click();
    for (const width of [1440,768,390]) {
      await organizer.setViewportSize({width,height:900});
      expect(await organizer.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await alex.screenshot({path:info.outputPath(`group-invite-${width}.png`),animations:"disabled"});
    }
    await organizer.getByLabel("Confirmed email for Alex").fill(guestEmail);
    await organizer.getByRole("button",{name:"Create private invite"}).click();
    await expect(organizer.getByText("Invitation queued.",{exact:false})).toBeVisible();
    const invite=await organizer.getByLabel("Private guest invite link").inputValue();
    await guest.goto(invite);
    await guest.getByRole("button",{name:"Join this group"}).click();
    await expect(guest).toHaveURL(eventPath);
    await expect(guest.getByRole("heading",{name:"Your appointment"})).toBeVisible();
    await expect(guest.getByText("Alex · Beauty style")).toBeVisible();
    await expect(guest.getByText("Jordan",{exact:false})).toHaveCount(0);
    await expect(guest.getByText("$282.99",{exact:false})).toHaveCount(0);
    await expect(guest.getByText("One group protection fee",{exact:false})).toHaveCount(0);
    await expect(guest.getByText("Recorded paid",{exact:false})).toHaveCount(0);
    await expect(guest.getByRole("button",{name:"Open sandbox deposit checkout"})).toHaveCount(0);
    await guest.getByLabel("Private guest notes").fill("Please avoid fragrance.");
    await guest.getByRole("button",{name:"Save my intake"}).click();
    await expect(guest.getByRole("status")).toContainText("updated");
    await stylist.reload();
    const stylistRoster=stylist.getByRole("heading",{name:"Requested participants"}).locator("..");
    await expect(stylistRoster.getByText("Private guest intake · Please avoid fragrance.")).toBeVisible();
    await organizer.reload();
    await expect(organizer.getByText("Please avoid fragrance.",{exact:false})).toHaveCount(0);
    expect(await guest.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  }finally{
    await Promise.all([stylistContext.close(),guestContext.close()]);
  }
});
