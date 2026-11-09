import React from "react";
import { Link, useParams } from "react-router-dom";
import { FaArrowRight, FaCheckCircle, FaTimesCircle } from "react-icons/fa";
import MarketingLayout from "../layout/MarketingLayout";
import Eyebrow from "../components/Eyebrow";
import FaqAccordion from "../components/FaqAccordion";
import useMarketingMeta from "../hooks/useMarketingMeta";
import { SOLUTION_PAGES } from "../content/solutionPages";
import { PRODUCT_PAGES } from "../content/productPages";
import { PRODUCTS } from "../content/products";
import NotFound from "../../pages/NotFound/NotFound";

export default function SolutionPage() {
  const { slug } = useParams();
  const data = SOLUTION_PAGES[slug];

  useMarketingMeta({
    title: data?.title || "Solutions",
    description: data?.metaDescription,
    path: `/solutions/${slug}`,
  });

  if (!data) return <NotFound />;

  const relevant = (data.relevantProducts || [])
    .map((pSlug) => ({ slug: pSlug, page: PRODUCT_PAGES[pSlug] }))
    .filter((r) => r.page)
    .map((r) => ({ ...r, product: PRODUCTS.find((p) => p.key === r.page.key) }));

  return (
    <MarketingLayout>
      {(openDemo) => (
        <>
          {/* ── Hero ── */}
          <section className="border-b border-slate-200 bg-[#f7faf8]">
            <div className="mx-auto max-w-4xl px-4 py-14 text-center sm:px-6 lg:px-8 lg:py-20">
              <Eyebrow>{data.title}</Eyebrow>
              <h1 className="mt-3 text-3xl font-extrabold leading-[1.1] tracking-tight text-slate-950 sm:text-4xl lg:text-[2.6rem]">
                {data.heroHeadline}
              </h1>
              <p className="mx-auto mt-4 max-w-2xl text-base leading-7 text-slate-600">{data.heroSubhead}</p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => openDemo()}
                  className="inline-flex items-center gap-2 border border-[#FF8C00] bg-[#FF8C00] px-5 py-3 text-sm font-bold text-white transition hover:bg-[#e67e00]"
                >
                  Book a Free Demo <FaArrowRight />
                </button>
              </div>
            </div>
          </section>

          {/* ── Pain points ── */}
          <section className="mx-auto max-w-5xl px-4 py-14 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <Eyebrow>What you're dealing with</Eyebrow>
              <h2 className="mt-2 text-2xl font-extrabold text-slate-950 sm:text-3xl">Sound familiar?</h2>
            </div>
            <div className="mt-8 grid gap-3">
              {data.painPoints.map((point) => (
                <div key={point} className="flex items-start gap-3 border border-slate-200 bg-white p-4">
                  <FaTimesCircle className="mt-0.5 flex-shrink-0 text-red-400" />
                  <p className="text-sm leading-6 text-slate-700">{point}</p>
                </div>
              ))}
            </div>
          </section>

          {/* ── Why Milik ── */}
          <section className="border-y border-slate-200 bg-[#f7faf8] py-14">
            <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
              <div className="max-w-2xl">
                <Eyebrow>How Milik helps</Eyebrow>
                <h2 className="mt-2 text-2xl font-extrabold text-slate-950 sm:text-3xl">Built around how you actually work.</h2>
              </div>
              <div className="mt-8 grid gap-3">
                {data.whyMilik.map((point) => (
                  <div key={point} className="flex items-start gap-3 border border-slate-200 bg-white p-4">
                    <FaCheckCircle className="mt-0.5 flex-shrink-0 text-[#0B3B2E]" />
                    <p className="text-sm leading-6 text-slate-700">{point}</p>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* ── Relevant products ── */}
          {relevant.length > 0 && (
            <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
              <div className="max-w-2xl">
                <Eyebrow>The right products for you</Eyebrow>
                <h2 className="mt-2 text-2xl font-extrabold text-slate-950 sm:text-3xl">Where to start.</h2>
              </div>
              <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {relevant.map(({ slug: pSlug, product }) => {
                  const Icon = product.icon;
                  return (
                    <Link key={pSlug} to={`/products/${pSlug}`} className="group border border-slate-200 bg-white p-5 transition hover:border-[#0B3B2E]">
                      <div className="inline-flex border border-slate-200 bg-slate-50 p-2.5 text-lg text-[#0B3B2E]"><Icon /></div>
                      <h3 className="mt-3 text-sm font-extrabold text-slate-900">{product.title}</h3>
                      <p className="mt-1.5 text-xs leading-5 text-slate-600">{product.description}</p>
                      <p className="mt-3 inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-[#0B3B2E]">
                        Explore product <FaArrowRight className="text-[9px] transition group-hover:translate-x-0.5" />
                      </p>
                    </Link>
                  );
                })}
              </div>
            </section>
          )}

          {/* ── FAQ ── */}
          <section className="border-t border-slate-200 bg-[#f7faf8] py-14">
            <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8">
              <div className="text-center">
                <Eyebrow>FAQ</Eyebrow>
                <h2 className="mt-2 text-2xl font-extrabold text-slate-950 sm:text-3xl">Common questions.</h2>
              </div>
              <div className="mt-8">
                <FaqAccordion items={data.faqs} />
              </div>
            </div>
          </section>

          {/* ── Final CTA ── */}
          <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
            <div className="grid gap-6 border border-slate-200 bg-white p-8 lg:grid-cols-[1fr_auto] lg:items-center">
              <div>
                <Eyebrow>Ready to see it in action?</Eyebrow>
                <h2 className="mt-2 text-2xl font-extrabold text-slate-950 sm:text-3xl">Book a free demo, built around your business.</h2>
                <p className="mt-3 max-w-xl text-sm leading-6 text-slate-600">
                  Our team will reach out personally to walk you through exactly what matters for your situation.
                </p>
              </div>
              <div className="flex flex-col gap-3 sm:flex-row">
                <button
                  type="button"
                  onClick={() => openDemo()}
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
