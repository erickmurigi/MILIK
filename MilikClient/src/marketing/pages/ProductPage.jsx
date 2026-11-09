import React from "react";
import { Link, useParams } from "react-router-dom";
import { FaArrowRight, FaCheckCircle } from "react-icons/fa";
import MarketingLayout from "../layout/MarketingLayout";
import Eyebrow from "../components/Eyebrow";
import FaqAccordion from "../components/FaqAccordion";
import BrandPattern from "../components/BrandPattern";
import useMarketingMeta from "../hooks/useMarketingMeta";
import { PRODUCT_PAGES } from "../content/productPages";
import { PRODUCTS } from "../content/products";
import NotFound from "../../pages/NotFound/NotFound";

/** A coded (not screenshotted) visual built from the page's own feature list
 * — same "built, not stale" reasoning as the homepage's hero visual. Keeps
 * every product page visually consistent without needing a captured
 * screenshot per page. */
function FeatureVisual({ data }) {
  const firstGroup = data.featureGroups[0];
  return (
    <BrandPattern eyebrow={firstGroup.title}>
      <ul className="space-y-2.5">
        {firstGroup.items.slice(0, 4).map((item) => (
          <li key={item} className="flex items-start gap-2.5 border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold leading-5 text-slate-800">
            <FaCheckCircle className="mt-0.5 flex-shrink-0 text-[#0B3B2E]" />
            {item}
          </li>
        ))}
      </ul>
    </BrandPattern>
  );
}

export default function ProductPage() {
  const { slug } = useParams();
  const data = PRODUCT_PAGES[slug];

  // Hooks must run unconditionally — guard the lookup result, not the hook call.
  useMarketingMeta({
    title: data?.title || "Product",
    description: data?.metaDescription,
    path: `/products/${slug}`,
  });

  if (!data) return <NotFound />;

  const connected = PRODUCTS.filter((p) => data.connectedModules?.includes(p.key));

  return (
    <MarketingLayout>
      {(openDemo) => (
        <>
          {/* ── Hero ── */}
          <section className="relative overflow-hidden bg-[#0B3B2E]">
            <svg aria-hidden className="pointer-events-none absolute -left-20 -top-20 h-96 w-96 opacity-60" viewBox="0 0 360 360" fill="none">
              <rect x="0" y="0" width="220" height="220" stroke="white" strokeOpacity="0.06" strokeWidth="16" />
              <rect x="110" y="90" width="180" height="180" stroke="#FF8C00" strokeOpacity="0.12" strokeWidth="12" />
            </svg>
            <div className="relative mx-auto grid max-w-7xl gap-10 px-4 py-12 sm:px-6 lg:grid-cols-2 lg:items-start lg:gap-14 lg:px-8 lg:py-16">
              <div>
                <p className="inline-flex items-center gap-2 border border-white/20 bg-white/10 px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.24em] text-[#FF8C00]">{data.title}</p>
                <h1 className="mt-4 text-3xl font-extrabold leading-[1.1] tracking-tight text-white sm:text-4xl lg:text-[2.6rem]">
                  {data.heroHeadline}
                </h1>
                <p className="mt-4 max-w-xl text-base leading-7 text-white/75">{data.heroSubhead}</p>
                <div className="mt-6 flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => openDemo(data.included ? [] : [data.key])}
                    className="inline-flex items-center gap-2 border border-[#FF8C00] bg-[#FF8C00] px-5 py-3 text-sm font-bold text-white transition hover:bg-[#e67e00]"
                  >
                    Book a Free Demo <FaArrowRight />
                  </button>
                  <Link
                    to="/login"
                    className="inline-flex items-center gap-2 border border-white/40 px-5 py-3 text-sm font-bold text-white transition hover:bg-white/10"
                  >
                    Existing customer sign in
                  </Link>
                </div>
              </div>
              <FeatureVisual data={data} />
            </div>
          </section>

          {/* ── Problems ── */}
          <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <Eyebrow>The problem</Eyebrow>
              <h2 className="mt-2 text-2xl font-extrabold text-slate-950 sm:text-3xl">What {data.title.toLowerCase()} is actually hard about.</h2>
            </div>
            <div className="mt-8 grid gap-4 sm:grid-cols-3">
              {data.problems.map((p) => (
                <div key={p.title} className="border border-slate-200 bg-white p-5">
                  <h3 className="text-sm font-extrabold text-slate-900">{p.title}</h3>
                  <p className="mt-2 text-xs leading-5 text-slate-600">{p.description}</p>
                </div>
              ))}
            </div>
          </section>

          {/* ── Feature groups ── */}
          <section className="border-y border-slate-200 bg-[#f7faf8] py-14">
            <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
              <div className="max-w-2xl">
                <Eyebrow>What's included</Eyebrow>
                <h2 className="mt-2 text-2xl font-extrabold text-slate-950 sm:text-3xl">Everything {data.title} covers.</h2>
              </div>
              <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {data.featureGroups.map((group) => (
                  <div key={group.title} className="border border-slate-200 bg-white p-5">
                    <h3 className="text-sm font-extrabold text-slate-900">{group.title}</h3>
                    <ul className="mt-3 space-y-2">
                      {group.items.map((item) => (
                        <li key={item} className="flex items-start gap-2 text-xs leading-5 text-slate-600">
                          <FaCheckCircle className="mt-0.5 flex-shrink-0 text-[#0B3B2E]" />
                          {item}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* ── Workflow ── */}
          <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <Eyebrow>How it works</Eyebrow>
              <h2 className="mt-2 text-2xl font-extrabold text-slate-950 sm:text-3xl">A practical workflow, start to finish.</h2>
            </div>
            <div className="mt-8 grid gap-4 lg:grid-cols-2">
              {data.workflow.map((step, i) => (
                <div key={step.title} className="relative border border-slate-200 bg-[#f7faf8] p-6">
                  <span className="absolute right-4 top-3 select-none text-5xl font-extrabold leading-none text-[#0B3B2E]/[0.06]">{String(i + 1).padStart(2, "0")}</span>
                  <div className="inline-flex h-8 w-8 items-center justify-center border border-[#0B3B2E] bg-[#0B3B2E] text-xs font-extrabold text-white">{i + 1}</div>
                  <h3 className="mt-4 text-base font-extrabold text-slate-900">{step.title}</h3>
                  <p className="mt-2 text-sm leading-6 text-slate-600">{step.description}</p>
                </div>
              ))}
            </div>
          </section>

          {/* ── Connected modules ── */}
          {connected.length > 0 && (
            <section className="border-y border-slate-200 bg-[#f7faf8] py-14">
              <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
                <div className="max-w-2xl">
                  <Eyebrow>Works alongside</Eyebrow>
                  <h2 className="mt-2 text-2xl font-extrabold text-slate-950 sm:text-3xl">Connected modules.</h2>
                </div>
                <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {connected.map((p) => {
                    const Icon = p.icon;
                    return (
                      <Link key={p.key} to={p.href} className="group border border-slate-200 bg-white p-5 transition hover:border-[#0B3B2E]">
                        <div className="inline-flex border border-slate-200 bg-slate-50 p-2.5 text-lg text-[#0B3B2E]"><Icon /></div>
                        <h3 className="mt-3 text-sm font-extrabold text-slate-900">{p.title}</h3>
                        <p className="mt-1.5 text-xs leading-5 text-slate-600">{p.description}</p>
                        <p className="mt-3 inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-[#0B3B2E]">
                          Explore <FaArrowRight className="text-[9px] transition group-hover:translate-x-0.5" />
                        </p>
                      </Link>
                    );
                  })}
                </div>
              </div>
            </section>
          )}

          {/* ── FAQ ── */}
          <section className="mx-auto max-w-4xl px-4 py-14 sm:px-6 lg:px-8">
            <div className="text-center">
              <Eyebrow>FAQ</Eyebrow>
              <h2 className="mt-2 text-2xl font-extrabold text-slate-950 sm:text-3xl">Questions about {data.title}.</h2>
            </div>
            <div className="mt-8">
              <FaqAccordion items={data.faqs} />
            </div>
          </section>

          {/* ── Final CTA ── */}
          <section className="mx-auto max-w-7xl px-4 pb-14 sm:px-6 lg:px-8">
            <div className="grid gap-6 border border-slate-200 bg-white p-8 lg:grid-cols-[1fr_auto] lg:items-center">
              <div>
                <Eyebrow>Ready to get started?</Eyebrow>
                <h2 className="mt-2 text-2xl font-extrabold text-slate-950 sm:text-3xl">See {data.title} in your own workspace.</h2>
                <p className="mt-3 max-w-xl text-sm leading-6 text-slate-600">
                  Book a free demo and our team will reach out personally to get you started — no automated signup, no waiting around.
                </p>
              </div>
              <div className="flex flex-col gap-3 sm:flex-row">
                <button
                  type="button"
                  onClick={() => openDemo(data.included ? [] : [data.key])}
                  className="inline-flex items-center justify-center gap-2 border border-[#FF8C00] bg-[#FF8C00] px-5 py-3 text-sm font-bold text-white transition hover:bg-[#e67e00]"
                >
                  Book a Free Demo <FaArrowRight />
                </button>
              </div>
            </div>
          </section>
        </>
      )}
    </MarketingLayout>
  );
}
