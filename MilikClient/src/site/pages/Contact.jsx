import SiteLayout from "../SiteLayout";
import useMarketingMeta from "../../marketing/hooks/useMarketingMeta";
import DemoForm from "../DemoForm";
import { EMAIL, PHONE_DISPLAY, PHONE_TEL, PHONE2_DISPLAY, PHONE2_TEL, WHATSAPP_URL } from "../config";


export default function Contact() {
  useMarketingMeta({ title: "Book a free demo", description: "Book a free Milik demo. We walk you through property management, sales, car wash, payroll, stock or client billing on a setup like yours.", path: "/contact" });
  return (
    <SiteLayout>
    <section className="hero">
      <div className="wrap">
        <div className="sectionHead">
          <h1>Book a free <em>demo</em>.</h1>
          <p className="lead">Tell us about your business and we will call to set up a walkthrough on a setup like yours.</p>
        </div>
        <div className="contactGrid">
          <DemoForm />
          <div className="reach">
            <a href={WHATSAPP_URL}><b>WhatsApp</b><span>{PHONE_DISPLAY}, the fastest way to reach us</span></a>
            <a href={`tel:${PHONE_TEL}`}><b>Call</b><span>{PHONE_DISPLAY}</span></a>
            <a href={`tel:${PHONE2_TEL}`}><b>Or call</b><span>{PHONE2_DISPLAY}</span></a>
            <a href={`mailto:${EMAIL}`}><b>Email</b><span>{EMAIL}</span></a>
          </div>
        </div>
      </div>
    </section>
    </SiteLayout>
  );
}
