import { describe, expect, it } from "vitest";
import { certificateExceptionsSetting, certificateHost, errorCodeLabel, parseCertificateExceptions, withHost, withoutHost } from "./certificates";

describe("certificate exceptions", () => {
  it("keeps lowercase host names, no scheme, no port", () => {
    expect(certificateHost("https://API.Spike.example.com:8443/x?y")).toBe("api.spike.example.com");
    expect(certificateHost("https://xn--bcher-kva.de/")).toBe("xn--bcher-kva.de");
    expect(certificateHost("wss://live.example.com/socket")).toBe("live.example.com");
    expect(certificateHost("http://example.com/")).toBeNull();
    expect(certificateHost("not a url")).toBeNull();
  });

  it("stores and reads the daemon's format exactly", () => {
    const hosts = withHost(withHost([], "api.spike.example.com"), "api.spike.example.com");
    expect(certificateExceptionsSetting.key).toBe("browser.cert_exceptions");
    expect(certificateExceptionsSetting.scope).toBe("global");
    expect(certificateExceptionsSetting.format(hosts)).toBe('["api.spike.example.com"]');
    expect(certificateExceptionsSetting.parse('["api.spike.example.com"]')).toEqual(["api.spike.example.com"]);
    expect(withoutHost(hosts, "api.spike.example.com")).toEqual([]);
  });

  it("drops what isn't a host name", () => {
    expect(parseCertificateExceptions('["Example.COM.", "https://x.com", "a.com:443", 7, "", "ok.dev"]')).toEqual([
      "example.com",
      "ok.dev",
    ]);
    expect(parseCertificateExceptions("{")).toEqual([]);
    expect(parseCertificateExceptions(null)).toEqual([]);
  });
});

describe("errorCodeLabel", () => {
  it("prints Chromium's name, with NET:: for a certificate", () => {
    expect(errorCodeLabel(-201, "ERR_CERT_DATE_INVALID")).toBe("NET::ERR_CERT_DATE_INVALID");
    expect(errorCodeLabel(-202, "net::ERR_CERT_AUTHORITY_INVALID")).toBe("NET::ERR_CERT_AUTHORITY_INVALID");
    expect(errorCodeLabel(-105, "ERR_NAME_NOT_RESOLVED")).toBe("ERR_NAME_NOT_RESOLVED");
  });

  it("names a code Chromium left unnamed", () => {
    expect(errorCodeLabel(-102, "Unknown error")).toBe("ERR_CONNECTION_REFUSED");
    expect(errorCodeLabel(-9999, "")).toBe("ERROR -9999");
  });
});
