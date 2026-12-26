"use client";

import { useState } from "react";
import { categories } from "@/lib/beauty-catalog";
import { TreatmentCard } from "./TreatmentCard";
import { FilterChips } from "./FilterChips";

export function ServiceCategories() {
  const [active, setActive] = useState("All");
  const visible = categories.filter(category => active === "All" || active === category.name);
  return <>
    <FilterChips label="Service categories" items={["All", ...categories.map(category => category.name)]} value={active} onChange={setActive} />
    <div className="grid gap-x-4 gap-y-8 md:grid-cols-2 md:gap-y-10 lg:grid-cols-3 lg:gap-y-12">
      {visible.map((category, index) => <TreatmentCard key={category.slug} treatment={{
        href: `/services/${category.slug}`, name: category.name, category: "Beauty services", image: category.image,
      }} index={index} />)}
    </div>
  </>;
}
