import { describe, expect, it } from "vitest";
import type { AgentModelOption } from "./model-picker-types";
import { createPiModelPicker } from "./pi-model-picker";

function createModelItem(model: AgentModelOption): HTMLElement {
  const item = document.createElement("button");
  const icon = document.createElement("img");
  icon.className = "agent-conversation__model-provider-icon";
  icon.src = model.iconUrl ?? "";
  icon.alt = "";
  const label = document.createElement("span");
  label.className = "agent-conversation__codex-settings-item-label";
  label.textContent = model.label;
  item.append(icon, label);
  if (model.id === "deepseek-v3.2") {
    const checkmark = document.createElement("span");
    checkmark.className = "agent-conversation__copy-icon";
    item.append(checkmark);
  }
  return item;
}

describe("Pi model picker provider icons", () => {
  it("opens a separate details popup on hover and removes it with the picker", async () => {
    const picker = createPiModelPicker({
      models: [{ id: "member", label: "Model", source: "flowix-cloud", subtitle: "Description", creditMultiplier: 0.2, reasoningConfig: { levels: ["low", "high"] } }],
      showMemberSection: true, selectedModelId: "member", memberLabel: "会员", mineLabel: "我的", recommendedLabel: "推荐", advancedLabel: "高级",
      emptyLabel: "空", personalEmptyLabel: "空", onAddCustomModel: () => {}, createModelItem,
    });
    document.body.append(picker);
    picker.querySelector<HTMLElement>(".agent-pi-model-picker__item-wrapper")!.dispatchEvent(new MouseEvent("mouseenter"));
    const popup = document.body.querySelector<HTMLElement>(".agent-pi-model-picker__details");
    expect(popup?.parentElement).toBe(document.body);
    expect(popup?.textContent).toContain("Description");
    expect(popup?.textContent).toContain("官价倍率：0.20x");
    expect(popup?.querySelectorAll("select option")).toHaveLength(3);
    picker.remove();
    await Promise.resolve();
    expect(document.body.querySelector(".agent-pi-model-picker__details")).toBeNull();
  });

  it("shows default thinking strength when none is configured", async () => {
    const picker = createPiModelPicker({
      models: [{ id: "member", label: "Model", source: "flowix-cloud" }],
      showMemberSection: true, selectedModelId: "member", memberLabel: "会员", mineLabel: "我的", recommendedLabel: "推荐", advancedLabel: "高级",
      emptyLabel: "空", personalEmptyLabel: "空", onAddCustomModel: () => {}, createModelItem,
    });
    document.body.append(picker);
    picker.querySelector<HTMLElement>(".agent-pi-model-picker__item-wrapper")!.dispatchEvent(new MouseEvent("mouseenter"));
    expect(document.body.querySelector(".agent-pi-model-picker__details")?.textContent).toContain("思考强度：默认");
    picker.remove();
    await Promise.resolve();
  });

  it("shows member and personal models in stacked sections", () => {
    const picker = createPiModelPicker({
      models: [
        {
          id: "member-model",
          label: "Member model",
          providerId: "flowix-cloud-member",
          providerName: "Flowix Cloud",
        },
        {
          id: "custom-model",
          label: "Custom model",
          providerId: "custom-provider",
          providerName: "My provider",
        },
      ],
      showMemberSection: true,
      selectedModelId: "custom-model",
      selectedProviderId: "custom-provider",
      memberLabel: "会员模型", recommendedLabel: "推荐", advancedLabel: "高级",
      mineLabel: "我的模型",
      emptyLabel: "没有模型",
      personalEmptyLabel: "还没有自定义模型",
      onAddCustomModel: () => {},
      createModelItem,
    });

    const categories = picker.querySelectorAll(".agent-pi-model-picker__category");
    expect(Array.from(categories).map((category) =>
      category.querySelector(".agent-pi-model-picker__category-label")?.textContent,
    )).toEqual(["高级", "我的模型"]);
    expect(picker.querySelector(".agent-pi-model-picker__item")?.textContent)
      .toContain("Member model");
    expect(categories[1]?.querySelector(".agent-pi-model-picker__item")?.textContent)
      .toContain("Custom model");
  });

  it("uses the personal model item layout when the member section is hidden", () => {
    const picker = createPiModelPicker({
      models: [
        {
          id: "custom-model",
          label: "custom-model",
          iconUrl: "https://example.com/provider-icons/custom.png",
          providerId: "custom-provider",
          providerName: "My provider",
        },
      ],
      showMemberSection: false,
      selectedModelId: "custom-model",
      selectedProviderId: "custom-provider",
      memberLabel: "会员模型", recommendedLabel: "推荐", advancedLabel: "高级",
      mineLabel: "我的模型",
      emptyLabel: "没有模型",
      personalEmptyLabel: "还没有自定义模型",
      onAddCustomModel: () => {},
      createModelItem,
    });

    const item = picker.querySelector<HTMLButtonElement>(".agent-pi-model-picker__item");
    const providerName = item?.querySelector(".agent-pi-model-picker__provider-name");
    expect(picker.querySelector(".agent-pi-model-picker__category-label")).toBeNull();
    expect(picker.querySelector(".agent-pi-model-picker__panel > .agent-pi-model-picker__models"))
      .not.toBeNull();
    expect(picker.querySelector(".agent-pi-model-picker__provider-label")).toBeNull();
    expect(item?.querySelector(".agent-pi-model-picker__provider-icon")).not.toBeNull();
    expect(providerName?.textContent).toBe("My provider");
    const checkmarkPlaceholder = item?.querySelector(
      ".agent-pi-model-picker__checkmark-placeholder",
    );
    expect(checkmarkPlaceholder?.getAttribute("aria-hidden")).toBe("true");
    expect(providerName?.nextElementSibling).toBe(checkmarkPlaceholder);
  });

  it("groups the recommended member model under its own heading", () => {
    const picker = createPiModelPicker({
      models: [
        { id: "other", label: "Other", source: "flowix-cloud", providerId: "flowix-cloud" },
        { id: "default", label: "Default", source: "flowix-cloud", providerId: "flowix-cloud", recommended: true },
        { id: "second", label: "Second", source: "flowix-cloud", providerId: "flowix-cloud", recommended: true },
      ],
      showMemberSection: true, selectedModelId: "default", selectedProviderId: "flowix-cloud",
      memberLabel: "会员", mineLabel: "我的", recommendedLabel: "推荐", advancedLabel: "高级",
      emptyLabel: "空", personalEmptyLabel: "空", onAddCustomModel: () => {}, createModelItem,
    });
    const sections = picker.querySelectorAll(".agent-pi-model-picker__panel > .agent-pi-model-picker__category");
    expect(sections[0]?.querySelector(".agent-pi-model-picker__category-label")?.textContent).toBe("推荐");
    expect(sections[0]?.querySelector(".agent-pi-model-picker__item")?.textContent).toContain("Default");
    expect(sections[0]?.querySelectorAll(".agent-pi-model-picker__item")).toHaveLength(2);
    expect(sections[1]?.querySelector(".agent-pi-model-picker__category-label")?.textContent).toBe("高级");
    expect(sections[1]?.querySelector(".agent-pi-model-picker__item")?.textContent).toContain("Other");
    expect(picker.querySelectorAll(".agent-pi-model-picker__item")).toHaveLength(3);
  });

  it("shows the provider icon before the model key in both stacked sections", () => {
    const picker = createPiModelPicker({
      models: [
        {
          id: "deepseek-v3.2",
          label: "deepseek-v3.2",
          subtitle: "稳定高速模型",
          creditMultiplier: 1.25,
          iconUrl: "https://staging-cloud.flowix.cc/provider-icons/deepseek.png",
          providerId: "flowix-cloud-member",
          providerName: "Flowix Cloud",
        },
        {
          id: "custom-model",
          label: "custom-model",
          iconUrl: "https://example.com/provider-icons/custom.png",
          providerId: "custom-provider",
          providerName: "My provider",
        },
      ],
      showMemberSection: true,
      selectedModelId: "deepseek-v3.2",
      selectedProviderId: "flowix-cloud-member",
      memberLabel: "会员模型", recommendedLabel: "推荐", advancedLabel: "高级",
      mineLabel: "我的模型",
      emptyLabel: "没有模型",
      personalEmptyLabel: "还没有自定义模型",
      onAddCustomModel: () => {},
      createModelItem,
    });

    const categories = picker.querySelectorAll(".agent-pi-model-picker__category");
    const memberItem = picker.querySelector<HTMLButtonElement>(".agent-pi-model-picker__item");
    expect(memberItem?.getAttribute("aria-description")).toBe("稳定高速模型");
    const memberIcon = memberItem?.querySelector(".agent-pi-model-picker__provider-icon");
    expect(memberIcon).not.toBeNull();
    expect(memberItem?.firstElementChild).toBe(memberIcon);
    expect(memberItem?.querySelector(".agent-conversation__codex-settings-item-label")?.textContent)
      .toBe("deepseek-v3.2");
    const multiplier = memberItem?.querySelector(".agent-pi-model-picker__multiplier");
    const checkmark = memberItem?.querySelector(".agent-conversation__copy-icon");
    expect(multiplier?.textContent).toBe("1.25x");
    expect(multiplier?.nextElementSibling).toBe(checkmark);

    const personalItem = categories[1]?.querySelector<HTMLButtonElement>(".agent-pi-model-picker__item");
    const personalIcon = personalItem?.querySelector(".agent-pi-model-picker__provider-icon");
    expect(personalIcon).not.toBeNull();
    expect(personalItem?.firstElementChild).toBe(personalIcon);
    expect(personalItem?.querySelector(".agent-conversation__codex-settings-item-label")?.textContent)
      .toBe("custom-model");
    const providerName = personalItem?.querySelector(".agent-pi-model-picker__provider-name");
    expect(providerName?.textContent).toBe("My provider");
    expect(providerName?.nextElementSibling?.classList.contains(
      "agent-pi-model-picker__checkmark-placeholder",
    )).toBe(true);
    expect(picker.querySelector(".agent-pi-model-picker__provider-label")).toBeNull();
  });
});
