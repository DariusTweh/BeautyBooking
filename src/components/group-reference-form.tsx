"use client";

import { useActionState } from "react";
import { updateGroupReference } from "@/app/group-actions";

export function GroupReferenceForm({ event, place, hasImage }: { event: string; place: string; hasImage: boolean }) {
  const [state,action,pending]=useActionState(updateGroupReference.bind(null,event,place),{message:""});
  return <form action={action} className="fv-stack">
    <label className="fv-field">Private reference photo (PNG or JPEG, up to 200 KB)
      <input type="file" name="reference" accept="image/png,image/jpeg" required />
    </label>
    <div className="fv-actions">
      <button className="fv-action fv-action--secondary" name="reference-action" value="upload" disabled={pending}>{hasImage ? "Replace photo" : "Save photo"}</button>
      {hasImage && <button className="fv-action fv-action--secondary" name="reference-action" value="remove" formNoValidate disabled={pending}>Remove photo</button>}
    </div>
    {state.message && <p role="status" className={state.ok ? "fv-feedback" : "fv-feedback fv-error"}>{state.message}</p>}
  </form>;
}
