import Form from "next/form";

export function NameSearch({ id, value = "", filters }: {
  id: string; value?: string; filters?: { service: string; location: string };
}) {
  return <Form action="/find" className="name-search" key={`${value}-${filters?.service}-${filters?.location}`}>
    <div className="field">
      <label htmlFor={id}>Professional or business name</label>
      <input id={id} name="name" type="search" required maxLength={100} defaultValue={value}
        placeholder="Enter a full name" enterKeyHint="search" />
    </div>
    {filters && <div className="form-grid">
      <div className="field"><label htmlFor={`${id}-service`}>Service (optional)</label>
        <input id={`${id}-service`} name="service" maxLength={60} defaultValue={filters.service} placeholder="e.g. knotless braids" /></div>
      <div className="field"><label htmlFor={`${id}-location`}>Location (optional)</label>
        <input id={`${id}-location`} name="location" maxLength={60} defaultValue={filters.location} placeholder="City or region" /></div>
    </div>}
    <button className="button">Search</button>
  </Form>;
}
