import { ShieldAlert } from "lucide-react";

export default function BlockedPage() {
    return (
        <div className="max-w-prose mx-auto px-4 sm:px-6 py-20 text-center">
            <ShieldAlert size={48} className="mx-auto text-warn mb-4" />
            <h1 className="text-2xl font-semibold tracking-tight">Not available in your region</h1>
            <p className="mt-4 text-fg-muted leading-relaxed">
                Access to the purchase flow is restricted from jurisdictions where synthetic
                exposure to US securities may be regulated. This includes the United States,
                Singapore, mainland China, North Korea, and OFAC-sanctioned regions.
            </p>
            <p className="mt-4 text-sm text-fg-subtle">
                The transparency dashboard remains accessible.
            </p>
        </div>
    );
}
