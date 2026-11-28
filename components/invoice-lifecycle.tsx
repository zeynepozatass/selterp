import { Check, FileText, GitBranch, LockKeyhole, PackageCheck, RotateCcw, ShieldAlert, Wallet } from "lucide-react";
import { TransactionLink } from "@/components/ui/transaction-link";
import { activityForStatus, invoiceStatusLabel, type Activity, type Status } from "@/lib/escrow";

const mainPath = [
  { status: "Awaiting funding", icon: FileText },
  { status: "Funded", icon: LockKeyhole },
  { status: "Delivered", icon: PackageCheck },
  { status: "Released", icon: Wallet },
] as const;

const exceptions = [
  { status: "Disputed", icon: ShieldAlert, after: "From Delivered", description: "A buyer dispute can end in release or refund." },
  { status: "Refunded", icon: RotateCcw, after: "From Funded or Disputed", description: "A delivery timeout or dispute can return funds to the buyer." },
] as const;

export function InvoiceLifecycle({ status, activity }: { status: Status; activity: Activity[] }) {
  const reached = new Set(activity.map((entry) => entry.status));
  reached.add("Awaiting funding");
  reached.add(status);
  if (status !== "Awaiting funding") reached.add("Funded");
  if (status === "Delivered" || status === "Disputed" || status === "Released" || reached.has("Disputed")) {
    reached.add("Delivered");
  }

  return <section className="invoice-lifecycle" aria-labelledby="lifecycle-heading">
    <h2 id="lifecycle-heading">Invoice lifecycle</h2>
    <ol className="payment-progress">
      {mainPath.map(({ status: step, icon: Icon }) => {
        const current = step === status;
        const visited = reached.has(step);
        const transaction = activityForStatus(step, activity);
        const StateIcon = !current && visited ? Check : Icon;
        return <li key={step} aria-current={current ? "step" : undefined} data-complete={visited && !current}>
          <StateIcon size={17} aria-hidden="true" />
          <div><strong>{invoiceStatusLabel(step)}</strong>
            {current && <small>Current state</small>}
            {visited && !current && <span className="sr-only">Reached</span>}
            {transaction && <TransactionLink signature={transaction.signature} label={`${invoiceStatusLabel(step)} transaction`} />}
          </div>
        </li>;
      })}
    </ol>
    <div className="lifecycle-branches">
      <h3><GitBranch size={15} aria-hidden="true" /> Alternate paths</h3>
      <ul>
        {exceptions.map(({ status: step, icon: Icon, after, description }) => {
          const current = status === step;
          const transaction = activityForStatus(step, activity);
          return <li key={step} aria-current={current ? "step" : undefined} data-complete={reached.has(step) && !current}>
            <Icon size={17} aria-hidden="true" />
            <div><strong>{step}</strong><small>{current ? "Current state" : after}</small><p>{description}</p>
              {transaction && <TransactionLink signature={transaction.signature} label={`${step} transaction`} />}
            </div>
          </li>;
        })}
      </ul>
    </div>
  </section>;
}
