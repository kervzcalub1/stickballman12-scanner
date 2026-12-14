// Where a shipment was received ("Inbounding from" on Receiving, Step 1). The warehouse works
// out of more than one place; the KEY is what is stored (batches.inbound_site,
// items.inbound_site), the label is what people read. Add a place here and nowhere else.
export const INBOUND_SITES = [
  { key: 'manheim', label: 'Manheim (Main)' },
  { key: 'up_to_hill', label: 'Up to Hill' },
  { key: 'kreadys_farm', label: "Kready's Farm" },
  { key: 'cristines_section', label: "Cristine's Section (House)" },
];

/** A stored key, or null for anything that is not one of the places above. */
export const cleanInboundSite = (v) => (INBOUND_SITES.some((s) => s.key === v) ? v : null);

export const inboundSiteLabel = (key) => INBOUND_SITES.find((s) => s.key === key)?.label || '';
