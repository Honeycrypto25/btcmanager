// Issuer / recipient details frozen on each invoice at issue time (see the
// companySnapshot / clientSnapshot columns). Pure helpers -- usable from both
// server actions and client components.

export interface CompanySnapshot {
    name: string;
    representativeName: string;
    registrationNumber: string;
    vatNumber: string;
    address: string;
    bankName: string;
    sortCode: string;
    accountNumber: string;
    iban: string;
}

export interface ClientSnapshot {
    name: string;
    representativeName: string;
    email: string;
    vatNumber: string;
    addressLine1: string;
    addressLine2: string;
    city: string;
    region: string;
    postalCode: string;
    country: string;
}

type CompanyLike = Omit<CompanySnapshot, "registrationNumber"> & { registrationNumber: string | null };

export function companySnapshotOf(c: CompanyLike): CompanySnapshot {
    return {
        name: c.name,
        representativeName: c.representativeName,
        registrationNumber: c.registrationNumber ?? "",
        vatNumber: c.vatNumber,
        address: c.address,
        bankName: c.bankName,
        sortCode: c.sortCode,
        accountNumber: c.accountNumber,
        iban: c.iban,
    };
}

export function clientSnapshotOf(c: ClientSnapshot): ClientSnapshot {
    return {
        name: c.name,
        representativeName: c.representativeName,
        email: c.email,
        vatNumber: c.vatNumber,
        addressLine1: c.addressLine1,
        addressLine2: c.addressLine2,
        city: c.city,
        region: c.region,
        postalCode: c.postalCode,
        country: c.country,
    };
}

function parse<T>(text: string | null | undefined): T | null {
    if (!text) return null;
    try {
        return JSON.parse(text) as T;
    } catch {
        return null;
    }
}

/** The company details this invoice was issued with (falls back to the live record for older invoices). */
export function resolveCompany(inv: { companySnapshot?: string | null; company: CompanyLike }): CompanySnapshot {
    return parse<CompanySnapshot>(inv.companySnapshot) ?? companySnapshotOf(inv.company);
}

/** The client details this invoice was issued with (falls back to the live record for older invoices). */
export function resolveClient(inv: { clientSnapshot?: string | null; client: ClientSnapshot }): ClientSnapshot {
    return parse<ClientSnapshot>(inv.clientSnapshot) ?? clientSnapshotOf(inv.client);
}
