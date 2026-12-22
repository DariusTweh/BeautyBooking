import Form from "next/form";

export function NameSearch({ id, value = "" }: { id: string; value?: string }) {
  return (
    <Form action="/find" className="name-search" key={value}>
      <label htmlFor={id}>Professional or business name</label>
      <div className="search-row">
        <input id={id} name="name" type="search" required maxLength={100} defaultValue={value}
          placeholder="e.g. Desert Braid Studio" enterKeyHint="search" />
        <button className="button">Search</button>
      </div>
    </Form>
  );
}
