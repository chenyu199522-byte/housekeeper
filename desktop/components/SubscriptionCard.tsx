import React from "react";
import {expenseMark, financeCardStyle, FinanceGlyph} from "./FinanceCardMark";
import { Bot, Car, House, Monitor, ShieldCheck } from "lucide-react";
import type { FinanceRecurring } from "../types";
import {
  subscriptionBrand,
  subscriptionMoney,
  subscriptionTiming,
} from "../services/subscriptionPresentation";
import "./subscription-agenda.css";

const SubscriptionCard: React.FC<{
  plan: FinanceRecurring;
  timing: ReturnType<typeof subscriptionTiming>;
  showYear: boolean;
  currency: string;
  language: string;
  categoryLabel: string;
  onOpen: () => void;
}> = ({ plan, timing, showYear, currency, language, categoryLabel, onOpen }) => {
  const brand = subscriptionBrand(plan, categoryLabel);
  const genericMark = expenseMark(`${plan.description} ${categoryLabel}`);
  const Icon = brand === "home" ? House : brand === "tesla" ? Car : brand === "openai" ? Bot : brand === "apple" ? Monitor : ShieldCheck;
  const frequency = { weekly: "每周", monthly: "每月", yearly: "每年" }[
    plan.frequency
  ];
  const income = plan.type === "income";
  const cadence = (frequency ?? "") + (income ? "入账" : "扣款");
  const amount = (income ? "+" : "") + subscriptionMoney(plan.amount, currency, language);
  const valid = timing.daysUntil !== null;
  const soon = timing.daysUntil === 0 || timing.daysUntil === 1;
  const [year, month, day] = timing.date.split("-");
  const label = [plan.description, cadence, amount, valid && timing.date, timing.label].filter(Boolean).join(" · ");
  return (
    <button
      type="button"
      className={`subscription-card subscription-${brand}`}
      style={brand === "generic" ? financeCardStyle(genericMark) : undefined}
      data-subscription-id={plan.id}
      data-brand={brand}
      onClick={onOpen}
      title={label}
      aria-label={label}
    >
      {valid ? (
        <time className="subscription-calendar" dateTime={timing.date}>
          <span>{showYear ? `${year}/${month}` : `${Number(month)}月`}</span>
          <b>{day}</b>
        </time>
      ) : <span className="subscription-calendar" aria-label="日期待核对">待核对</span>}
      <span className="subscription-icon" aria-hidden="true">
        {brand === "generic" ? <FinanceGlyph slot={genericMark.slot} icon={genericMark.icon}/> :
          <FinanceGlyph slot={'subscription.'+brand} icon={Icon}/>}
      </span>
      <span className="subscription-copy">
        <span className="subscription-name">{plan.description}</span>
        {(income || plan.frequency !== "monthly") && <span className="subscription-frequency">{cadence}</span>}
      </span>
      <span className="subscription-value">
        <strong className={`subscription-amount ${income ? "positive" : "negative"}`}>{amount}</strong>
        {soon && <span className="subscription-due" data-days-until={timing.daysUntil}>{timing.label}</span>}
      </span>
    </button>
  );
};
export default SubscriptionCard;
