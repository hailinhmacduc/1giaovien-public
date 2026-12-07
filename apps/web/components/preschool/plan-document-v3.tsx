"use client";
import React, { useState } from "react";
import { DOMAINS, planKindLabel, type VisualPlanInput } from "../../lib/preschool/plans.js";
import { ageLabel } from "../../lib/preschool/workspace.js";
import { DOMAIN_ICONS } from "../../lib/preschool/illustrations.js";
import { PreschoolIllustration } from "./illustration.js";
import { CheckCircle2, ChevronDown, Clock, Eye, Tag } from "../ui/icons.js";

const OBJECTIVE_GROUPS = [
  { key: "knowledge", title: "Kiến thức", tone: "sky" },
  { key: "skills", title: "Kỹ năng", tone: "leaf" },
  { key: "attitude", title: "Thái độ", tone: "sun" },
] as const;

const DETAIL_SECTIONS = [
  { key: "childContext", title: "Đặc điểm của trẻ" },
  { key: "organization", title: "Hình thức tổ chức" },
  { key: "safetyAndInclusion", title: "An toàn và hỗ trợ cá nhân" },
  { key: "evaluationAndAdjustment", title: "Đánh giá và điều chỉnh" },
  { key: "familyConnection", title: "Phối hợp với gia đình" },
] as const;

export function PreschoolPlanDocumentV3({ plan }: { plan: VisualPlanInput }) {
  const content = plan.content;
  const [expanded, setExpanded] = useState(false);
  const domain = DOMAINS.find((item) => item.value === content.domain)?.label;
  const DomainIcon = DOMAIN_ICONS[content.domain];
  const details = DETAIL_SECTIONS.filter((section) => content.details[section.key].trim());
  const materialGroups = [
    { title: "Của cô", items: content.materials.teacher },
    { title: "Của trẻ", items: content.materials.children },
  ].filter((group) => group.items.length > 0);
  const hasGoals = OBJECTIVE_GROUPS.some((group) => content.objectives[group.key].length > 0) || content.expectedOutcomes.length > 0;
  return (
    <article className="ps-plan-document ps-plan-v3" aria-label={`Giáo án ${plan.title}`}>
      <header className="ps-v3-hero">
        <PreschoolIllustration name={content.cover} fallback={DomainIcon} size="cover" />
        <div>
          <p className="ps-v3-kind">{planKindLabel(plan.kind)}</p>
          <h2>{plan.title}</h2>
          <div className="ps-document-meta">
            <span>{ageLabel(plan.ageGroup)}</span>
            <span>{domain}</span>
            <span><Clock size={14} /> {content.durationMinutes} phút</span>
            {content.theme ? <span><Tag size={14} /> {content.theme}</span> : null}
            {plan.scheduledDate ? (
              <span>
                {plan.scheduledDate.split("-").reverse().join("/")}
                {plan.scheduledTime ? ` · ${plan.scheduledTime}` : ""}
              </span>
            ) : null}
          </div>
          {content.summary ? <p className="ps-v3-summary">{content.summary}</p> : null}
        </div>
      </header>

      {hasGoals ? (
        <section className="ps-v3-section">
          <h3>Mục tiêu</h3>
          <div className="ps-v3-goals">
            {OBJECTIVE_GROUPS.map((group) => content.objectives[group.key].length ? (
              <section key={group.key} className={`ps-v3-goal ps-tone-${group.tone}`}>
                <h4>{group.title}</h4>
                <ul>{content.objectives[group.key].map((item, index) => <li key={index}>{item}</li>)}</ul>
              </section>
            ) : null)}
          </div>
          {content.expectedOutcomes.length ? (
            <section className="ps-v3-outcomes">
              <h4>Trẻ sẽ làm được</h4>
              <ul>
                {content.expectedOutcomes.map((item, index) => (
                  <li key={index}><CheckCircle2 size={16} /> <span>{item}</span></li>
                ))}
              </ul>
            </section>
          ) : null}
        </section>
      ) : null}

      {materialGroups.length ? (
        <section className="ps-v3-section">
          <h3>Chuẩn bị</h3>
          <div className="ps-v3-materials">
            {materialGroups.map((group) => (
              <section key={group.title}>
                <h4>{group.title}</h4>
                <ul>
                  {group.items.map((item, index) => (
                    <li key={index}>
                      <PreschoolIllustration name={item.illustration} fallback={DomainIcon} size="chip" />
                      <span>{item.name}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </section>
      ) : null}

      <section className="ps-v3-section">
        <h3>Tiến trình tổ chức</h3>
        <ol className="ps-v3-timeline" aria-label="Tiến trình tổ chức">
          {content.steps.map((step, index) => (
            <li key={index} className="ps-v3-step">
              <div className="ps-v3-step-rail">
                <span className="ps-v3-step-index">{index + 1}</span>
                <span className="ps-v3-minutes">{step.minutes} phút</span>
              </div>
              <PreschoolIllustration name={step.illustration} fallback={DomainIcon} size="step" />
              <div className="ps-v3-step-body">
                <h4>{step.title}</h4>
                <div className="ps-v3-roles">
                  {step.teacher.length ? (
                    <section>
                      <h5>Cô</h5>
                      <ul>{step.teacher.map((item, i) => <li key={i}>{item}</li>)}</ul>
                    </section>
                  ) : null}
                  {step.children.length ? (
                    <section>
                      <h5>Trẻ</h5>
                      <ul>{step.children.map((item, i) => <li key={i}>{item}</li>)}</ul>
                    </section>
                  ) : null}
                </div>
                {step.observationCue ? (
                  <p className="ps-v3-observe"><Eye size={15} /> <span>Quan sát: {step.observationCue}</span></p>
                ) : null}
              </div>
            </li>
          ))}
        </ol>
      </section>

      {details.length ? (
        <section className="ps-v3-section ps-v3-more">
          <button type="button" className="ps-v3-more-toggle" aria-label="Xem thêm chi tiết" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
            <span>Xem thêm chi tiết</span> <ChevronDown size={16} />
          </button>
          <div className={`ps-v3-more-body${expanded ? "" : " is-collapsed"}`}>
            {details.map((section) => (
              <section key={section.key} className="ps-document-section">
                <h3>{section.title}</h3>
                <p>{content.details[section.key]}</p>
              </section>
            ))}
          </div>
        </section>
      ) : null}

      <p className="ps-document-footnote">Bản kế hoạch do giáo viên xem xét và điều chỉnh theo tình hình thực tế của lớp.</p>
    </article>
  );
}
