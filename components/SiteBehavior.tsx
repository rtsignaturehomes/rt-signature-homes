"use client";

import { useEffect } from "react";

// Netlify Forms only processes POSTs to the static file it detected at deploy time.
const NETLIFY_FORM_PATH = "/netlify-forms.html";
const REQUEST_TIMEOUT_MS = 15000;

function queryValue(name: string) {
  return new URLSearchParams(window.location.search).get(name) || "";
}

function contextFromPath(pathname: string) {
  const parts = pathname.split("/").filter(Boolean);
  if (parts[0] === "services" && parts[1]) return { serviceContext: parts[1], metroContext: "" };
  if (parts[0] === "service-areas" && parts[1] && parts[2]) {
    return { serviceContext: parts[2], metroContext: parts[1] };
  }
  if (parts[0] === "service-areas" && parts[1]) return { serviceContext: "", metroContext: parts[1] };
  return { serviceContext: "", metroContext: "" };
}

function showStatus(form: HTMLFormElement, message: string) {
  let status = form.querySelector<HTMLElement>(".form-status");
  if (!status) {
    status = document.createElement("p");
    status.className = "form-status";
    status.setAttribute("role", "alert");
    form.appendChild(status);
  }
  status.textContent = message;
}

declare global {
  interface Window {
    GPortalForm?: {
      send(values: Record<string, string>, formName?: string): void;
      tap(label: string, place?: string): void;
      booked(label?: string): void;
    };
  }
}

// G Portal (GS Marketing): consultation forms are sent by this file, so they carry
// data-gp-ignore and the lead is reported here, only after the send succeeded.
function reportToGPortal(values: Record<string, string>) {
  try {
    const clean: Record<string, string> = {};
    for (const [key, value] of Object.entries(values)) if (value) clean[key] = value;
    window.GPortalForm?.send(clean, "Consultation form");
  } catch {
    // tracking must never affect the form
  }
}

async function submitConsultation(form: HTMLFormElement) {
  const submissionId = form.dataset.submissionId || crypto.randomUUID();
  form.dataset.submissionId = submissionId;
  const data = new FormData(form);
  const startedAt = Number(form.dataset.startedAt || Date.now());
  const context = contextFromPath(window.location.pathname);
  const firstName = String(data.get("first_name") || "");
  const lastName = String(data.get("last_name") || "");
  const payload = {
    name: `${firstName} ${lastName}`.trim(),
    firstName,
    lastName,
    email: String(data.get("email") || ""),
    phone: String(data.get("phone") || ""),
    zip: String(data.get("zip") || ""),
    propertyAddress: String(data.get("propertyAddress") || ""),
    projectType: String(data.get("service") || ""),
    budget: String(data.get("budget") || ""),
    timing: String(data.get("timing") || ""),
    preferredContact: String(data.get("preferredContact") || ""),
    message: String(data.get("message") || ""),
    smsConsent: data.get("smsConsent") === "on",
    website: String(data.get("website") || ""),
    formStartedAt: startedAt,
    landingPage: window.location.pathname,
    conversionPage: window.location.href,
    referrer: document.referrer,
    campaign: queryValue("utm_campaign"),
    source: queryValue("utm_source"),
    medium: queryValue("utm_medium"),
    term: queryValue("utm_term"),
    content: queryValue("utm_content"),
    gclid: queryValue("gclid"),
    gbraid: queryValue("gbraid"),
    wbraid: queryValue("wbraid"),
    fbclid: queryValue("fbclid"),
    deviceCategory: window.matchMedia("(max-width: 800px)").matches ? "mobile" : "desktop",
    serviceContext: context.serviceContext,
    metroContext: context.metroContext,
    landingVariant: "general",
    attribution_token: String(data.get("attribution_token") || "") || undefined,
  };

  const netlifyBody = new URLSearchParams();
  netlifyBody.set("form-name", "consultation");
  for (const [key, value] of data.entries()) {
    if (typeof value === "string") netlifyBody.set(key, value);
  }
  netlifyBody.set("name", payload.name);
  netlifyBody.set("smsConsent", payload.smsConsent ? "on" : "");
  netlifyBody.set("landingPage", payload.landingPage);
  netlifyBody.set("conversionPage", payload.conversionPage);
  netlifyBody.set("referrer", payload.referrer);
  netlifyBody.set("campaign", payload.campaign);
  netlifyBody.set("source", payload.source);
  netlifyBody.set("medium", payload.medium);
  netlifyBody.set("term", payload.term);
  netlifyBody.set("content", payload.content);
  netlifyBody.set("gclid", payload.gclid);
  netlifyBody.set("gbraid", payload.gbraid);
  netlifyBody.set("wbraid", payload.wbraid);
  netlifyBody.set("fbclid", payload.fbclid);
  netlifyBody.set("deviceCategory", payload.deviceCategory);
  netlifyBody.set("serviceContext", payload.serviceContext);
  netlifyBody.set("metroContext", payload.metroContext);
  netlifyBody.set("landingVariant", payload.landingVariant);
  netlifyBody.set("submissionId", submissionId);

  // Retries reuse the submission ID, so a form Netlify already accepted is not sent again.
  let netlifyAccepted = form.dataset.netlifyAccepted === submissionId;
  if (!netlifyAccepted) {
    try {
      const netlifyResponse = await fetch(NETLIFY_FORM_PATH, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: netlifyBody.toString(),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      netlifyAccepted = netlifyResponse.ok;
      if (netlifyAccepted) form.dataset.netlifyAccepted = submissionId;
      else console.error(`Netlify Forms rejected the consultation form with HTTP ${netlifyResponse.status}`);
    } catch (error) {
      console.error("Netlify Forms submission failed", error);
    }
  }

  let result: { leadId?: string; message?: string } = {};
  try {
    const response = await fetch("/api/consultation", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...payload, submissionId, netlifyForms: netlifyAccepted ? "accepted" : "failed" }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    result = (await response.json().catch(() => ({}))) as typeof result;
    if (!response.ok) console.error(`Consultation API responded with HTTP ${response.status}`, result.message);
  } catch (error) {
    console.error("Consultation API request failed", error);
  }

  if (result.leadId || netlifyAccepted) {
    reportToGPortal({
      name: payload.name,
      phone: payload.phone,
      email: payload.email,
      zip: payload.zip,
      address: payload.propertyAddress,
      service: payload.projectType,
      budget: payload.budget,
      timing: payload.timing,
      preferredContact: payload.preferredContact,
      message: payload.message,
    });
  }

  if (result.leadId) {
    window.location.assign(`/thank-you/?ref=${encodeURIComponent(result.leadId)}`);
    return;
  }
  if (netlifyAccepted) {
    window.location.assign("/thank-you/");
    return;
  }
  showStatus(form, result.message || "We could not send your request. Please call us or try again shortly.");
}

export function SiteBehavior({ mobileNav }: { mobileNav: string }) {
  useEffect(() => {
    const startedAt = Date.now();
    document.querySelectorAll<HTMLFormElement>(".consultation-form").forEach((form) => {
      form.dataset.startedAt = String(startedAt);
      form.removeAttribute("action");
      form.setAttribute("data-gp-ignore", "");
    });

    const onClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;

      // Whole service card acts as a link to its service page. If the click is on
      // the card but not on an actual link/button, follow the card's inner link.
      const serviceCard = target.closest<HTMLElement>(".service-card");
      if (serviceCard && !target.closest("a") && !target.closest("button")) {
        const link =
          serviceCard.querySelector<HTMLAnchorElement>(".service-card-content a[href]") ||
          serviceCard.querySelector<HTMLAnchorElement>("a[href]");
        if (link) {
          window.location.href = link.href;
          return;
        }
      }

      if (target.closest("#mobile-navigation a")) {
        document.querySelector("#mobile-navigation")?.remove();
        document.querySelector(".mobile-menu-button")?.setAttribute("aria-expanded", "false");
        document.querySelector(".mobile-menu-button")?.setAttribute("aria-label", "Open navigation");
        document.body.classList.remove("nav-open");
      }
      const button = target.closest<HTMLButtonElement>(".mobile-menu-button");
      if (!button) return;
      const open = button.getAttribute("aria-expanded") !== "true";
      button.setAttribute("aria-expanded", String(open));
      button.setAttribute("aria-label", open ? "Close navigation" : "Open navigation");
      document.querySelector("#mobile-navigation")?.remove();
      if (open && mobileNav) {
        document.querySelector(".site-header")?.insertAdjacentHTML("afterend", mobileNav);
      }
      document.body.classList.toggle("nav-open", open);
    };

    const onSubmit = (event: SubmitEvent) => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement) || !form.classList.contains("consultation-form")) return;
      event.preventDefault();
      if (!form.reportValidity() || form.dataset.submitting === "true") return;
      form.dataset.submitting = "true";
      void submitConsultation(form).finally(() => {
        delete form.dataset.submitting;
      });
    };

    const onChange = (event: Event) => {
      const target = event.target;
      if (!(target instanceof HTMLSelectElement) || target.name !== "preferredContact") return;
      const form = target.closest("form");
      if (!form) return;
      let email = form.querySelector<HTMLInputElement>('input[name="email"]');
      if (target.value === "email") {
        if (!email) {
          const phone = form.querySelector('input[name="phone"]');
          const field = document.createElement("label");
          field.innerHTML = 'Email address<input name="email" type="email" autocomplete="email" required>';
          phone?.parentElement?.insertAdjacentElement("afterend", field);
          email = field.querySelector("input");
        }
        email!.required = true;
      } else if (email) {
        email.required = false;
      }
    };

    document.addEventListener("click", onClick);
    document.addEventListener("submit", onSubmit);
    document.addEventListener("change", onChange);
    return () => {
      document.removeEventListener("click", onClick);
      document.removeEventListener("submit", onSubmit);
      document.removeEventListener("change", onChange);
    };
  }, [mobileNav]);

  return null;
}
