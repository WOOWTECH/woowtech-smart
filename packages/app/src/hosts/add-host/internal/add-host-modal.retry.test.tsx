/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { Alert } from "react-native";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Render the production form. Only native presentation and the host probe are replaced.
const state = vi.hoisted(() => ({ compact: true, probe: vi.fn() }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, args?: { endpoint?: string }) =>
      key.endsWith("failedToConnect") ? `We failed to connect to ${args?.endpoint}.` : key,
  }),
}));
vi.mock("@/runtime/woowtech-host-confirmations", () => ({
  isHostConfirmationDeclined: () => false,
}));
vi.mock("@/utils/test-daemon-connection", () => ({
  DaemonConnectionTestError: class extends Error {},
  getConnectionAuthFailureReason: () => null,
}));
vi.mock("@/components/ui/press-highlight", async () => ({
  PressHighlight: (await import("react-native")).View,
}));
vi.mock("@/constants/layout", () => ({ useIsCompactFormFactor: () => state.compact }));
vi.mock("@/runtime/host-runtime", () => ({
  useHosts: () => [],
  useHostMutations: () => ({
    probeAndUpsertDirectConnection: state.probe,
    beginLinkPairing: () => ({ submit: vi.fn() }),
  }),
}));
vi.mock("@/components/adaptive-modal-sheet", async () => {
  const R = await import("react");
  return {
    AdaptiveModalSheet: ({ visible, children }: { visible: boolean; children: React.ReactNode }) =>
      visible ? R.createElement("div", null, children) : null,
    AdaptiveTextInput: (p: { testID?: string; onChangeText?: (text: string) => void }) =>
      R.createElement("input", {
        "data-testid": p.testID,
        onChange: (e: { target: { value: string } }) => p.onChangeText?.(e.target.value),
      }),
  };
});
vi.mock("@/components/ui/button", async () => {
  const R = await import("react");
  return {
    Button: (p: {
      testID?: string;
      onPress?: () => void;
      disabled?: boolean;
      children?: React.ReactNode;
    }) =>
      R.createElement(
        "button",
        {
          type: "button",
          "data-testid": p.testID,
          onClick: p.onPress,
          disabled: p.disabled,
        },
        p.children,
      ),
  };
});

let Form: typeof import("./add-host-modal").AddHostModal;
beforeAll(async () => {
  vi.stubGlobal("React", React);
  Form = (await import("./add-host-modal")).AddHostModal;
});
beforeEach(() => {
  vi.stubGlobal("React", React);
  state.compact = true;
  state.probe.mockReset();
  vi.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function openForm() {
  const saved = vi.fn();
  const close = vi.fn();
  render(<Form visible onClose={close} onSaved={saved} />);
  fireEvent.change(screen.getByTestId("direct-host-input"), { target: { value: "127.0.0.1" } });
  fireEvent.change(screen.getByTestId("direct-port-input"), { target: { value: "6770" } });
  return { saved, submit: () => fireEvent.click(screen.getByTestId("direct-host-submit")) };
}

describe("direct connection failure and retry presentation", () => {
  it("exposes compact connection failure inline without requiring an alert", async () => {
    state.probe.mockRejectedValue(new Error("connect ECONNREFUSED"));
    const f = openForm();
    f.submit();
    await waitFor(() =>
      expect(screen.getByTestId("direct-host-connection-error").textContent).toContain("127.0.0.1"),
    );
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(state.probe).toHaveBeenCalledTimes(1);
    expect(f.saved).not.toHaveBeenCalled();
  });

  it("retains the expanded-layout alert as well as the same inline failure marker", async () => {
    state.compact = false;
    state.probe.mockRejectedValue(new Error("connect ECONNREFUSED"));
    const f = openForm();
    f.submit();
    await waitFor(() => expect(screen.getByTestId("direct-host-connection-error")).toBeTruthy());
    expect(Alert.alert).toHaveBeenCalledTimes(1);
  });

  it("clears the failure on explicit retry and reports a subsequent successful connection", async () => {
    state.probe.mockRejectedValueOnce(new Error("connect ECONNREFUSED"));
    let finish: (value: unknown) => void = () => {};
    state.probe.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const f = openForm();
    f.submit();
    await screen.findByTestId("direct-host-connection-error");
    f.submit();
    await waitFor(() => expect(state.probe).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId("direct-host-connection-error")).toBeNull();
    finish({ profile: { serverId: "test-host" }, serverId: "test-host", hostname: "test-host" });
    await waitFor(() => expect(f.saved).toHaveBeenCalledTimes(1));
    expect(state.probe.mock.calls[0]).toEqual(state.probe.mock.calls[1]);
  });

  it("preserves failure after three explicit submissions without inventing a success or retrying itself", async () => {
    state.probe.mockRejectedValue(new Error("connect ECONNREFUSED"));
    const f = openForm();
    for (let count = 1; count <= 3; count++) {
      f.submit();
      await waitFor(() => expect(state.probe).toHaveBeenCalledTimes(count));
      await screen.findByTestId("direct-host-connection-error");
    }
    expect(f.saved).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(state.probe).toHaveBeenCalledTimes(3);
  });

  it("does not mark validation failure as a retryable connection failure", async () => {
    const f = openForm();
    fireEvent.change(screen.getByTestId("direct-port-input"), { target: { value: "invalid" } });
    f.submit();
    await screen.findByTestId("direct-host-input-error");
    expect(screen.queryByTestId("direct-host-connection-error")).toBeNull();
    expect(state.probe).not.toHaveBeenCalled();
  });

  it("does not start a second probe while the explicit retry is still pending", async () => {
    state.probe.mockRejectedValueOnce(new Error("connect ECONNREFUSED"));
    let failRetry: (reason: Error) => void = () => {};
    state.probe.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          failRetry = reject;
        }),
    );
    const f = openForm();
    f.submit();
    await screen.findByTestId("direct-host-connection-error");
    f.submit();
    await waitFor(() => expect(state.probe).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId("direct-host-connection-error")).toBeNull();
    f.submit();
    expect(state.probe).toHaveBeenCalledTimes(2);
    failRetry(new Error("connection timed out"));
    await screen.findByTestId("direct-host-connection-error");
    expect(f.saved).not.toHaveBeenCalled();
  });

  it("reclassifies invalid input after a network failure instead of reusing a stale retry marker", async () => {
    state.probe.mockRejectedValueOnce(new Error("connect ECONNREFUSED"));
    const f = openForm();
    f.submit();
    await screen.findByTestId("direct-host-connection-error");
    fireEvent.change(screen.getByTestId("direct-port-input"), { target: { value: "invalid" } });
    f.submit();
    await screen.findByTestId("direct-host-input-error");
    expect(screen.queryByTestId("direct-host-connection-error")).toBeNull();
    expect(state.probe).toHaveBeenCalledTimes(1);
    expect(f.saved).not.toHaveBeenCalled();
  });
});
