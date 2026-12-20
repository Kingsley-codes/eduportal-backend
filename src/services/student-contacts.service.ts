import { check, email, fields, text } from "../helpers/platform.js";
import { familyPhone } from "./family.service.js";

const relationships = ["father", "mother", "sibling", "guardian"] as const;

function emergencyContact(input: unknown) {
  check(input, "Provide an emergency contact");
  fields(input, ["name", "phone", "relationship", "email", "address"]);
  const value = input as Record<string, unknown>;
  const relationship = relationships.find((option) => option === value.relationship);
  check(relationship, "Choose a supported emergency contact relationship");

  return {
    name: text(value.name, "Contact name"),
    phone: familyPhone(value.phone, "Contact phone number"),
    relationship,
    ...(value.email ? { email: email(value.email) } : {}),
    ...(value.address ? { address: text(value.address, "Contact address", 300) } : {}),
  };
}

export function studentContacts(body: Record<string, unknown>) {
  return {
    contact: emergencyContact(body.contact),
    secondContact:
      body.secondContact === undefined || body.secondContact === null
        ? undefined
        : emergencyContact(body.secondContact),
  };
}
