import { approveGroupParticipation } from "@/app/operational-actions";
import { guidanceLines } from "@/lib/booking-guidance";
import { LegalConsent } from "@/components/legal-consent";
import type { Json } from "@/lib/database.types";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { requireIdentity } from "@/lib/session";
import { attestGroupAuthority } from "@/app/group-payment-actions";
import { bookingTime, policyDeadlines } from "@/lib/booking-format";
import { money } from "@/lib/format";
import { groupStatus, type GroupDetail, type GroupGuestDetail, type GroupReferenceSlot, type GuestQuote, type GroupQuote, type GroupSummary } from "@/lib/group-booking";
import { GroupActionForm, GroupQuoteFields, GroupRosterFields, GroupStartFields } from "./group-forms";
import { GroupIntakeFields } from "./group-intake-fields";
import { GroupReferenceForm } from "./group-reference-form";
import type { GroupPayment } from "@/lib/group-payments";
import { GroupPaidAmendments } from "./group-paid-amendments";
import { GroupAmendmentForm } from "./group-amendment-form";
import { GroupPaymentPanel } from "./group-payment-panel";

function Schedule({ quote, timezone, totals }: { quote: GroupQuote | GuestQuote; timezone: string; totals?: boolean }) {
  return <div className="fv-stack">
    <p>{bookingTime(quote.start,timezone)} to {bookingTime(quote.end,timezone)}</p>
    {quote.location && <p>Venue or area · {quote.location}</p>}
    {quote.readyBy && <p>Ready by {bookingTime(quote.readyBy,timezone)}</p>}
    {quote.items.length ? <ol className="fv-unlisted fv-stack">{quote.items.map(item => <li className="fv-record" key={item.id}>
      <strong>{item.name} · {item.service}</strong>
      <p>{bookingTime(item.start,timezone)} to {bookingTime(item.end,timezone)} · {item.duration} min</p>
      <p>{money(item.labor + item.materials)}{totals && ` · ${item.buffer} min buffer`}</p>
      {item.prep && <p className="fv-message">Preparation · {item.prep}</p>}
    </li>)}</ol> : <p>You do not have a service on this version of the agreement.</p>}
    {totals && "total" in quote && <>
      <p>Labor {money(quote.labor)} · Materials {money(quote.materials)}</p>
      <p>One proposed group protection fee {money(quote.protection)} · <strong>Total {money(quote.total)}</strong></p>
    </>}
    <p className="fv-message">{quote.terms}</p>
  </div>;
}

function GroupCancellationRule({ start, timezone }: { start: string; timezone: string }) {
  const cutoff = new Date(Date.parse(start) - 24 * 60 * 60 * 1000);
  return <p>Group cancellation rule: a stylist cancellation refunds paid deposits and the one protection fee. A customer cancellation by {bookingTime(cutoff.toISOString(), timezone)} also receives that full refund. Later cancellations and contested guest changes require human financial review.</p>;
}

function Command({ command,group,label,quote }: { command:string;group:string;label:string;quote?:string }) {
  return <GroupActionForm command={command} target={group} operation={randomUUID()} label={label}>
    {quote && <input type="hidden" name="quote" value={quote}/>}
  </GroupActionForm>;
}

export function GroupsList({ groups, professional = false }: { groups: GroupSummary[]; professional?: boolean }) {
  return groups.length ? <ul className="fv-unlisted fv-stack">{groups.map(group=><li className="fv-record" key={group.id}>
    <Link href={professional ? `/pro/groups/${group.id}` : `/groups/${group.id}`}>{group.title}</Link>
    <p>{group.business} · {bookingTime(group.start,group.timezone)} · {groupStatus(group)}</p>
  </li>)}</ul> : <p className="fv-muted">No group events yet.</p>;
}

function GuestDashboard({ group, direct }: {group:GroupGuestDetail;direct:boolean}) {
  return <>
    <section className="fv-card fv-stack">
      <h2>Your appointment</h2>
      {group.guest.cancelRequested && <p role="status">{(group.guest.cancelConfirmed || direct)
        ? "Your place has been cancelled." : "Cancellation requested. The organizer will see the change for the next quote."}</p>}
      {group.accepted?.items.length ? <Schedule quote={group.accepted} timezone={group.timezone} />
        : <p>{group.accepted ? "You do not have a service in the accepted group agreement."
          : `Requested service: ${group.guest.service.name}. Your time and price will appear after the organizer accepts a quote.`}</p>}
      {group.canChange && !group.accepted && !!group.services?.length && <GroupActionForm command="guest_service"
        target={group.id} operation={randomUUID()} label="Save service selection">
        <input type="hidden" name="guest" value={group.guest.id}/>
        <GroupIntakeFields services={group.services} initial={group.services.find(service=>service.name===group.guest.service.name)?.id}
          notes={group.guest.intake} chosen={group.guest.service.addOns?.map(item=>item.id)} />
      </GroupActionForm>}
    </section>
    {group.canChange && <section className="fv-card fv-stack">
      <h2>Your private intake</h2>
      <p>Only you and the stylist can read these notes.</p>
      <GroupActionForm command="guest_intake" target={group.id} operation={randomUUID()} label="Save my intake">
        <label className="fv-field">Private guest notes <textarea name="body" maxLength={1000} rows={3} defaultValue={group.guest.intake}/></label>
      </GroupActionForm>
      <details><summary>Cancel my place</summary>
        <p>{direct ? "Cancelling releases your appointment time. The other appointments stay scheduled."
          : "The group keeps its confirmed time until the organizer accepts a revised quote."}</p>
        <Command command="guest_cancel" group={group.id} label="Request my cancellation"/>
      </details>
    </section>}
  </>;
}

function Roster({ group, sponsorIntent, references }: {group:GroupDetail; sponsorIntent: readonly string[]; references: GroupReferenceSlot[]}) {
  return <section className="fv-card fv-stack">
    <h2>Requested participants</h2>
    <ul className="fv-unlisted fv-stack">{group.guests.map(guest => <li className="fv-record fv-stack" key={guest.id}>
      <strong>{guest.name} · {guest.serviceSnapshot.name}</strong>
      <p>{guest.requested ? "Requested" : guest.cancelConfirmed ? "Cancelled" : guest.cancelRequested ? "Cancellation requested" : "Removal requested"}</p>
      {guest.intake && <p className="fv-message">{guest.intake}</p>}
      {guest.privateIntake && <p className="fv-message">Private guest intake · {guest.privateIntake}</p>}
      {group.role==="stylist" && !!guest.serviceSnapshot.addOns?.length && <p>Requested add-ons · {guest.serviceSnapshot.addOns.map(item=>item.name).join(", ")}</p>}
      {group.role === "stylist" && group.accepted && group.status === "confirmed" && guest.requested && <details>
        <summary>Review request-only participation</summary>
        <GroupAmendmentForm action={approveGroupParticipation.bind(null, group.id, guest.id)} label="Approve participation">
          <label className="fv-field">Reason<textarea name="reason" maxLength={500} rows={2} required /></label>
        </GroupAmendmentForm>
      </details>}
      {group.role==="organizer" && !group.accepted && guest.requested && !guest.linked && !guest.invited
        && !references.some(slot=>slot.guest===guest.id && slot.canEdit) && <details>
        <summary>Record authority for {guest.name}</summary>
        <GroupAmendmentForm action={attestGroupAuthority.bind(null,group.id,guest.id)} label="Record authority">
          <label className="fv-field">I am this participant’s
            <select name="authority" required defaultValue="">
              <option value="" disabled>Select your role</option>
              <option value="self">Service recipient</option>
              <option value="organizer_managed">Authorized representative</option>
              <option value="guardian">Authorized guardian</option>
            </select>
          </label>
          <LegalConsent scope="guardian" />
          <label className="fv-check"><input type="checkbox" name="authority-consent" required /> I have authority to accept service terms for this participant.</label>
        </GroupAmendmentForm>
      </details>}
      {group.role==="organizer" && !group.accepted && guest.requested && references.some(slot=>slot.guest===guest.id && slot.canEdit) && <details>
        <summary>Choose service for {guest.name}</summary>
        <GroupActionForm command="guest_service" target={group.id} operation={randomUUID()} label="Save service selection">
          <input type="hidden" name="guest" value={guest.id} />
          <GroupIntakeFields services={group.services} initial={guest.service} chosen={guest.serviceSnapshot.addOns?.map(item=>item.id)} />
        </GroupActionForm>
      </details>}
      {group.role==="organizer" && group.canChange && guest.requested && !guest.linked && <details>
        <summary>{guest.invited ? "Manage guest invitation" : "Invite this guest"}</summary>
        <GroupActionForm command="invite" target={group.id} operation={randomUUID()} label="Create private invite">
          <input type="hidden" name="guest" value={guest.id}/>
          <label className="fv-field">Confirmed email for {guest.name} <input type="email" name="email" maxLength={254} required/></label>
        </GroupActionForm>
        {guest.invited && <GroupActionForm command="revoke_invite" target={group.id} operation={randomUUID()} label="Revoke guest link">
          <input type="hidden" name="guest" value={guest.id}/>
        </GroupActionForm>}
      </details>}
      {guest.linked && <p className="fv-muted">Guest joined</p>}
      {sponsorIntent.includes(guest.id) && <p className="fv-muted">Sponsorship planned. Confirm separately before payment.</p>}
    </li>)}</ul>
    {group.role==="organizer" && group.canChange && <details>
      <summary>Request guest, service, or time changes</summary>
      <p>Any accepted quote and its time stay in effect until you accept a revised quote.</p>
      <GroupActionForm command="revise" target={group.id} operation={randomUUID()} label="Request changes">
        <input type="hidden" name="revision" value={group.revision}/>
        <GroupStartFields start={group.start} occurrence={group.startOccurrence} includeReady ready={group.ready} readyOccurrence={group.readyOccurrence}/>
        <label className="fv-field">Venue or area (optional) <input name="location" defaultValue={group.location} maxLength={120}/></label>
        <GroupRosterFields services={group.services} guests={group.guests} minimum={1}/>
      </GroupActionForm>
    </details>}
  </section>;
}

function ManagerDashboard({ group,payment,sponsorIntent,references }: {group: GroupDetail;payment:GroupPayment;sponsorIntent:readonly string[];references:GroupReferenceSlot[]}) {
  const active = group.guests.filter(guest=>guest.requested);
  const estimate = active.reduce((sum,guest)=>
    sum+guest.serviceSnapshot.labor+guest.serviceSnapshot.materials,0);
  const missingServices = active.filter(guest=>!guest.service).length;
  const scheduled = (group.accepted ?? group.offered)?.items.filter(item=>active.some(guest=>guest.id===item.id)) ?? [];
  const workload = scheduled.length ? scheduled.reduce((minutes,item)=>minutes+item.duration,0) :
    active.reduce((minutes,guest)=>minutes+guest.serviceSnapshot.duration,0);
  const currentPayments = payment.guests.filter(guest=>active.some(place=>place.id===guest.id));
  return <>
    {group.role==="stylist" && <section className="fv-card fv-stack">
      <h2>Group progress</h2>
      <p>{active.length} participants · {workload} service minutes</p>
      <div className="fv-form-grid">
        <p>{active.length-missingServices} of {active.length} services selected</p>
        <p>{scheduled.length} of {active.length} appointments allocated</p>
        <p>{currentPayments.filter(guest=>guest.accepted).length} of {active.length} quotes accepted</p>
        <p>{currentPayments.filter(guest=>guest.depositPaid>=guest.deposit && (guest.bookingFeePaid??0)>=(guest.bookingFee??0)).length} of {active.length} deposits covered</p>
        <p>{scheduled.filter(item=>item.prep).length} appointments with preparation instructions</p>
        <p>{references.filter(slot=>slot.reference).length} private reference photos available</p>
      </div>
    </section>}
    {!group.accepted && !group.offered && <section className="fv-card fv-stack">
      <h2>Requested schedule and estimate</h2>
      <p>{group.start.replace("T"," at ")} · {group.timezone.replaceAll("_"," ")}</p>
      {group.ready && <p>Ready by {group.ready.replace("T"," at ")}</p>}
      <p>Selected services estimate {money(estimate)}. The stylist sets the final schedule and quote.</p>
      {missingServices > 0 && <p role="status">{missingServices} {missingServices===1?"participant needs":"participants need"} to select a service.</p>}
    </section>}
    {group.accepted && <section className="fv-card fv-stack"><h2>Accepted agreement</h2>
      <Schedule quote={group.accepted} timezone={group.timezone} totals />
      {payment.policy?.version==="pilot_24h" && <GroupCancellationRule start={group.accepted.start} timezone={group.timezone}/>}
    </section>}
    {group.offered && <section className="fv-card fv-stack"><h2>{group.accepted ? "Proposed changes" : "Quote awaiting acceptance"}</h2>
      <p>Reserved until {bookingTime(group.offered.expiresAt,group.timezone)}.</p>
      <Schedule quote={group.offered} timezone={group.timezone} totals />
      <GroupCancellationRule start={group.offered.start} timezone={group.timezone}/>
      {group.role==="organizer" && <>
        <Command command="accept" group={group.id} quote={group.offered.id} label="Accept group quote"/>
        <Command command="reject_offer" group={group.id} quote={group.offered.id} label="Decline this quote"/>
      </>}
    </section>}
    {group.changesDeclined && <p role="status">The stylist declined the requested changes. The accepted agreement still applies.</p>}
    <Roster group={group} sponsorIntent={sponsorIntent} references={references}/>
    {group.role==="stylist" && group.canChange && !group.changesDeclined && !missingServices && group.guests.some(g=>g.requested) && <section className="fv-card fv-stack">
      <h2>Quote this group</h2>
      <p>Guests are served one at a time in the order shown. Every buffer is reserved on the calendar.</p>
      <GroupActionForm command="offer" target={group.id} operation={randomUUID()} label="Send group quote" timezone={group.timezone}>
        <GroupQuoteFields group={group} />
      </GroupActionForm>
    </section>}
    {((group.role==="stylist" && group.status==="requested") || group.canCancel ||
      (group.role==="stylist" && group.status==="confirmed" && group.accepted && Date.parse(group.accepted.end)<=Date.now())) &&
      <section className="fv-card fv-stack">
        <h2>Manage event</h2>
        {group.role==="stylist" && group.status==="requested" && <details><summary>Decline event request</summary>
          <Command command="decline" group={group.id} label="Confirm decline"/>
        </details>}
        {group.role==="stylist" && group.canCancel && group.hasRevision && !group.changesDeclined && <details><summary>Decline requested changes</summary>
          <Command command="decline_changes" group={group.id} label="Keep accepted event"/>
        </details>}
        {group.canCancel && <details><summary>Cancel the whole event</summary>
          <Command command="cancel" group={group.id} label="Confirm event cancellation"/>
        </details>}
        {group.role==="stylist" && group.status==="confirmed" && group.accepted && Date.parse(group.accepted.end)<=Date.now() &&
          <Command command="complete" group={group.id} label="Mark event completed"/>}
      </section>}
    {group.history.length>0 && <section className="fv-card fv-stack"><h2>Agreement history</h2>
      {group.history.map(version=><details key={version.id}>
        <summary>Version {version.agreement.version} · {version.accepted ? "Accepted" : "Offered"} · {money(version.agreement.total)}</summary>
        <Schedule quote={version.agreement} timezone={group.timezone} totals />
      </details>)}
    </section>}
  </>;
}

export async function GroupDashboard({ group,payment }: {group: GroupDetail | GroupGuestDetail;payment:GroupPayment}) {
  const {client}=await requireIdentity();
  const [referenceResult,sponsorResult,policyResult,historyResult]=await Promise.all([
    client.rpc("group_reference_options",{wanted:group.id}),
    group.role==="organizer" ? client.rpc("group_read_sponsorship_intent",{wanted:group.id}) : null,
    client.rpc("group_policy_evidence",{wanted:group.id}),
    client.rpc("group_accepted_policy_history",{wanted:group.id}),
  ]);
  const sponsorIntent=sponsorResult?.data ?? [];
  const references=(referenceResult.data ?? []) as GroupReferenceSlot[];
  return <div className={"fv-stack"}>
    <Link className="fv-back-link" href={group.role==="stylist" ? "/pro/groups" : "/groups"}>← Group bookings</Link>
    <section className="fv-record">
      <h1>{group.title}</h1><p>{group.business} · <strong>{group.status==="cancelled" ? groupStatus(group) : payment.state==="provisional" ?
        payment.guests.some(guest=>guest.depositPaid > 0 || (guest.bookingFeePaid??0) > 0) ? "Partially funded" : "Provisional · awaiting deposits" :
        payment.state==="review" ? "Payment review required" : payment.state==="expired" ? "Payment deadline expired" : groupStatus(group)}</strong></p>
      <p className="fv-muted">{payment.state ? "Stripe sandbox only. No real money moves; protection is not a live policy." :
        "Scheduling only. No payment is collected and protection isn’t active."}</p>
    </section>
    {Array.isArray(policyResult.data) && !!policyResult.data.length && <section className="fv-card fv-stack">
      <h2>Participant policies</h2>
      {(policyResult.data as {guest:string;name:string;policy:Json;starts:string|null;acceptedAt:string|null}[]).map(place=><details key={place.guest}>
        <summary>{place.name} · {place.acceptedAt ? "Accepted" : "Review before accepting"}</summary>
        <ul>{guidanceLines(place.policy).map(line=><li key={line}>{line}</li>)}</ul>
        {place.starts && <dl>{policyDeadlines(place.policy,place.starts,group.timezone).map(deadline=><div key={deadline.label}>
          <dt>{deadline.label}</dt><dd>{deadline.time}</dd>
        </div>)}</dl>}
      </details>)}
    </section>}
    {Array.isArray(historyResult.data) && historyResult.data.length > 0 && <section className="fv-card fv-stack">
      <h2>Accepted group terms</h2>
      {(historyResult.data as {guest:string;name:string;quote:string;version:number;acceptedAt:string;starts:string;authority:string;
        policy:Json;current:boolean;cancelledAt:string|null;notifications:{status:string;type:string|null;at:string}[]}[]).map(place =>
        <details key={`${place.guest}:${place.quote}`}>
          <summary>{place.name} · Quote {place.version} · {place.current ? "Current" : "Previous"}</summary>
          <p>{bookingTime(place.starts,group.timezone)} · Accepted {bookingTime(place.acceptedAt,group.timezone)}
            {place.authority === "guardian" && " by recorded guardian"}</p>
          {place.cancelledAt && <p>Cancellation requested {bookingTime(place.cancelledAt,group.timezone)}</p>}
          <ul>{guidanceLines(place.policy).map(line => <li key={line}>{line}</li>)}</ul>
          <dl>{policyDeadlines(place.policy,place.starts,group.timezone).map(deadline =>
            <div key={deadline.label}><dt>{deadline.label}</dt><dd>{deadline.time}</dd></div>)}</dl>
          {!!place.notifications.length && <ul className="fv-records">{place.notifications.map((notice, index) =>
            <li key={index}>{notice.type?.replaceAll("_", " ") ?? "Appointment email"} · {notice.status} · {bookingTime(notice.at,group.timezone)}</li>)}</ul>}
        </details>)}
    </section>}
    <GroupPaymentPanel group={{id:group.id,role:group.role,cancelled:group.status==="cancelled"}} payment={payment}/>
    {!!references.length && <section className="fv-card fv-stack">
      <h2>Private reference photos</h2>
      {references.map(slot=><details key={slot.guest}>
        <summary>{slot.name} · {slot.reference ? "Photo available" : "Add reference photo"}</summary>
        {slot.reference && <Link href={`/groups/reference/${slot.reference}`}>Download private photo</Link>}
        {slot.canEdit && <GroupReferenceForm event={group.id} place={slot.guest} hasImage={!!slot.reference} />}
      </details>)}
    </section>}
    {payment.direct && <GroupPaidAmendments id={group.id} timezone={group.timezone} editablePlaces={group.role==="stylist"
      ? payment.guests.filter(guest => guest.depositPaid > 0 && !guest.completed
        && group.accepted?.items.some(item => item.id === guest.id && Date.parse(item.start) > Date.now()))
      : []}/>}
    {group.role==="guest" ? <GuestDashboard group={group} direct={!!payment.direct}/> : <ManagerDashboard group={group} payment={payment} sponsorIntent={sponsorIntent} references={references}/>}
  </div>;
}
