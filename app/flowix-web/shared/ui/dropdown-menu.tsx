import { subscribeFrameInteraction } from "./frame-interaction";
import * as React from "react";
import { createPortal } from "react-dom";
import { PopupSurface } from "./popup-scroll-area";
import { cn } from "@/lib/utils";
import { POPUP_SEPARATOR_CLASS } from "@shared/ui/popup-separator";
import { POPUP_MENU_SURFACE_CLASS } from "@shared/ui/popup-menu-styles";
import { consumeCellPopupTriggerClick } from "@shared/ui/consume-cell-popup-click";

type DropdownAlign = "start" | "center" | "end";
type DropdownSide = "top" | "bottom" | "right";

const VIEWPORT_MARGIN = 4;
const FALLBACK_MENU_SIZE = 160;
const POSITION_STABILIZE_DELAY_MS = 50;

// Context for managing dropdown state
interface DropdownMenuContextValue {
	open: boolean;
	disabled: boolean;
	setOpen: (open: boolean) => void;
	triggerRef: React.RefObject<HTMLElement | null>;
	anchorRect: DOMRect | null;
	setAnchorRect: (rect: DOMRect | null) => void;
	anchorToCell: boolean;
}

const DropdownMenuContext = React.createContext<DropdownMenuContextValue | null>(null);

function useDropdownContext() {
	const context = React.useContext(DropdownMenuContext);
	if (!context) {
		throw new Error("DropdownMenu components must be used within DropdownMenu");
	}
	return context;
}

interface DropdownMenuProps {
	children: React.ReactNode;
	className?: string;
	open?: boolean;
	onOpenChange?: (open: boolean) => void;
	anchorToCell?: boolean;
	disabled?: boolean;
}

interface DropdownTriggerChildProps {
	ref?: React.Ref<HTMLElement>;
	onClick?: React.MouseEventHandler<HTMLElement>;
	className?: string;
	"data-state"?: "open" | "closed";
	"data-flowix-cell-popup-trigger"?: "true";
	disabled?: boolean;
}

interface DropdownMenuContentProps {
	scrollerClassName?: string;
	/** Set false when children own their scrolling viewport. */
	scrollable?: boolean;
	children: React.ReactNode;
	align?: DropdownAlign;
	side?: DropdownSide;
	sideOffset?: number;
	className?: string;
	style?: React.CSSProperties;
	keepParentMenuOpen?: boolean;
	matchAnchorWidth?: boolean | number;
	autoFocusInput?: boolean;
	// Content 经 portal 渲染到 body, 触发器的 onMouseLeave 在其移入菜单时会先触发;
	// 由调用方配合延迟关闭实现 hover 型下拉窗。
	onMouseEnter?: React.MouseEventHandler<HTMLDivElement>;
	onMouseLeave?: React.MouseEventHandler<HTMLDivElement>;
}

interface MenuPosition {
	top: number;
	left: number;
}

function clamp(value: number, min: number, max: number) {
	return Math.max(min, Math.min(value, max));
}

function getMenuPosition({
	triggerRect,
	menuWidth,
	menuHeight,
	align,
	side,
	sideOffset,
}: {
	triggerRect: DOMRect;
	menuWidth: number;
	menuHeight: number;
	align: DropdownAlign;
	side: DropdownSide;
	sideOffset: number;
}): MenuPosition {
	const top = side === "top"
		? triggerRect.top - menuHeight - sideOffset
		: side === "right"
			? align === "center"
				? triggerRect.top + triggerRect.height / 2 - menuHeight / 2
				: align === "end"
					? triggerRect.bottom - menuHeight
					: triggerRect.top
			: triggerRect.bottom + sideOffset;

	const left = side === "right"
		? triggerRect.right + sideOffset
		: align === "center"
			? triggerRect.left + triggerRect.width / 2 - menuWidth / 2
			: align === "end"
				? triggerRect.right - menuWidth
				: triggerRect.left;

	return {
		top: clamp(top, VIEWPORT_MARGIN, window.innerHeight - menuHeight - VIEWPORT_MARGIN),
		left: clamp(left, VIEWPORT_MARGIN, window.innerWidth - menuWidth - VIEWPORT_MARGIN),
	};
}

function DropdownMenu({ children, className, open: controlledOpen, onOpenChange, anchorToCell = false, disabled = false }: DropdownMenuProps) {
	const [uncontrolledOpen, setUncontrolledOpen] = React.useState(false);
	const triggerRef = React.useRef<HTMLElement>(null);
	const [anchorRect, setAnchorRect] = React.useState<DOMRect | null>(null);
	const open = disabled ? false : controlledOpen !== undefined ? controlledOpen : uncontrolledOpen;
	React.useEffect(() => {
		if (!disabled) return;
		if (controlledOpen === undefined) setUncontrolledOpen(false);
		else if (controlledOpen) onOpenChange?.(false);
	}, [controlledOpen, disabled, onOpenChange]);
	const setOpen = React.useCallback(
		(newOpen: boolean) => {
			if (disabled) return;
			if (controlledOpen === undefined) {
				setUncontrolledOpen(newOpen);
			}
			onOpenChange?.(newOpen);
		},
		[controlledOpen, disabled, onOpenChange]
	);

	return (
		<DropdownMenuContext.Provider value={{ open, disabled, setOpen, triggerRef, anchorRect, setAnchorRect, anchorToCell }}>
			<div className={cn("relative", className)}>{children}</div>
		</DropdownMenuContext.Provider>
	);
}

function DropdownMenuTrigger({
	children,
	className,
	asChild,
	disabled: triggerDisabled,
	...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { asChild?: boolean }) {
	const { open, disabled, setOpen, triggerRef, setAnchorRect, anchorToCell } = useDropdownContext();
	const isDisabled = disabled || Boolean(triggerDisabled);

	const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
		if (isDisabled) return;
		if (anchorToCell) {
			const cell = e.currentTarget.closest("td");
			setAnchorRect(cell?.getBoundingClientRect() ?? e.currentTarget.getBoundingClientRect());
		}
		setOpen(!open);
		props.onClick?.(e);
	};

	// If asChild, expect a single child element that we can clone with merged props
	if (asChild && React.Children.count(children) === 1) {
		const child = React.Children.only(children) as React.ReactElement<DropdownTriggerChildProps>;
		return React.cloneElement(child, {
			ref: (el: HTMLElement | null) => {
				triggerRef.current = el;
				const childRef = child.props.ref;
				if (typeof childRef === "function") childRef(el);
				else if (childRef && typeof childRef === "object") childRef.current = el;
			},
			onClick: handleClick,
			disabled: isDisabled || Boolean(child.props.disabled),
			'data-state': open ? 'open' : 'closed',
			'data-flowix-cell-popup-trigger': anchorToCell ? 'true' : undefined,
		} as Record<string, unknown>);
	}

	return (
		<button
			ref={triggerRef as React.Ref<HTMLButtonElement>}
			{...props}
			disabled={isDisabled}
			onClick={handleClick}
			className={cn("cursor-pointer", className)}
			data-state={open ? "open" : "closed"}
			data-flowix-cell-popup-trigger={anchorToCell ? 'true' : undefined}
		>
			{children}
		</button>
	);
}

function DropdownMenuContent({
	children,
	scrollerClassName,
	scrollable = true,
	align = "start",
	side = "bottom",
	sideOffset = 4,
	className,
	style,
	keepParentMenuOpen = false,
	matchAnchorWidth = false,
	autoFocusInput = false,
	onMouseEnter,
	onMouseLeave,
}: DropdownMenuContentProps) {
	const { open, setOpen, triggerRef, anchorRect, anchorToCell } = useDropdownContext();
	const contentRef = React.useRef<HTMLDivElement>(null);
	const [position, setPosition] = React.useState<MenuPosition>({ top: 0, left: 0 });
	const [positioned, setPositioned] = React.useState(false);

	React.useLayoutEffect(() => {
		const trigger = triggerRef.current;
		if (!open || !trigger) {
			setPositioned(false);
			return;
		}

		let rafId = 0;
		let timeoutId = 0;

		const updatePosition = () => {
			const menu = contentRef.current;
			const menuWidth = menu?.offsetWidth ?? FALLBACK_MENU_SIZE;
			const menuHeight = menu?.offsetHeight ?? FALLBACK_MENU_SIZE;

			setPosition(anchorToCell && anchorRect
				? { top: anchorRect.top, left: anchorRect.left }
				: getMenuPosition({
				triggerRect: anchorRect ?? trigger.getBoundingClientRect(),
				menuWidth,
				menuHeight,
				align,
				side,
				sideOffset,
				}));
			setPositioned(true);
		};

		updatePosition();
		rafId = requestAnimationFrame(updatePosition);
		timeoutId = window.setTimeout(updatePosition, POSITION_STABILIZE_DELAY_MS);

		window.addEventListener("scroll", updatePosition, true);
		window.addEventListener("resize", updatePosition);

		return () => {
			cancelAnimationFrame(rafId);
			window.clearTimeout(timeoutId);
			window.removeEventListener("scroll", updatePosition, true);
			window.removeEventListener("resize", updatePosition);
		};
	}, [open, triggerRef, side, sideOffset, align, anchorRect, anchorToCell]);

	React.useEffect(() => {
		if (!open || !autoFocusInput) return;
		const focusInput = () => contentRef.current?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true });
		focusInput();
		const frameId = requestAnimationFrame(focusInput);
		const timeoutId = window.setTimeout(focusInput, 0);
		return () => {
			cancelAnimationFrame(frameId);
			window.clearTimeout(timeoutId);
		};
	}, [autoFocusInput, open]);

	React.useEffect(() => {
		if (!open || !anchorToCell) return;
		const closeOnTableScroll = () => setOpen(false);
		window.addEventListener("flowix:multidimensional-table-scroll", closeOnTableScroll);
		return () => window.removeEventListener("flowix:multidimensional-table-scroll", closeOnTableScroll);
	}, [open, anchorToCell, setOpen]);

	// Close on click outside
	// 用 pointerdown + capture 是因为:
	//   1) Tauri 2 在 macOS WKWebView 上对 data-tauri-drag-region 会注入 native
	//      drag overlay, 偶发吃掉 mousedown, 让 menu 在标题栏/侧栏其他位置关不掉。
	//      pointerdown 在 WebView2/webkit2gtk/WKWebView 触发时机更早, 命中率高。
	//   2) capture 阶段先于 base-ui <Tooltip> Trigger 内部的 pointerdown 处理,
	//      避免被 stopPropagation 短路。
	React.useEffect(() => {
		if (!open) return;

		const handleOutside = (target: Node, e?: PointerEvent) => {
			if (
				contentRef.current?.contains(target) ||
				triggerRef.current?.contains(target) ||
				(target instanceof Element && target.closest("[data-flowix-menu-child]"))
			) {
				return;
			}

			if (anchorToCell && e) consumeCellPopupTriggerClick(e);
			setOpen(false);
		};

		const handleClickOutside = (e: PointerEvent) => handleOutside(e.target as Node, e);
		const unsubscribe = subscribeFrameInteraction(document, frame => handleOutside(frame));
		document.addEventListener("pointerdown", handleClickOutside, true);
		return () => {
			unsubscribe();
			document.removeEventListener("pointerdown", handleClickOutside, true);
		};
	}, [open, setOpen, triggerRef, anchorToCell]);

	// Close on escape
	React.useEffect(() => {
		if (!open) return;

		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				setOpen(false);
			}
		};

		document.addEventListener("keydown", handleKeyDown);
		return () => document.removeEventListener("keydown", handleKeyDown);
	}, [open, setOpen]);

	if (!open) return null;
	if (typeof document === "undefined") return null;
	const belongsToListColumnPreview = Boolean(
		triggerRef.current?.closest("[data-memo-list-hover-preview]")
	);
	// 入场缩放的 transform-origin 跟随弹出方向 ── 从触发器那一侧长出来。
	const enterOrigin = side === "top"
		? "bottom center"
		: side === "right"
			? "center left"
			: "top center";

	return createPortal(
		<PopupSurface
			scrollable={scrollable}
			scrollerClassName={scrollerClassName}
			ref={contentRef}
				data-flowix-list-column-overlay={belongsToListColumnPreview ? "" : undefined}
				data-flowix-surface="popover"
			data-flowix-menu-child={keepParentMenuOpen ? "" : undefined}
			onMouseEnter={onMouseEnter}
			onMouseLeave={onMouseLeave}
			// `animate-in fade-in-0 zoom-in-95` 曾依赖 tw-animate-css 插件, 该
			// 插件在 Tailwind v3 下不生成任何 class (死类)。 统一改用共享关键帧
			// 类 `.flowix-popover-enter` (styles/index.css), 条件渲染挂载即播。
			className={cn(
				POPUP_MENU_SURFACE_CLASS,
				className
			)}
			style={{
				transformOrigin: enterOrigin,
				...(matchAnchorWidth && anchorRect ? { width: anchorRect.width * (typeof matchAnchorWidth === "number" ? matchAnchorWidth : 1) } : {}),
				...style,
				top: position.top,
				left: position.left,
				visibility: positioned ? style?.visibility : "hidden",
				pointerEvents: positioned ? style?.pointerEvents : "none",
			}}
		>
			{children}
		</PopupSurface>,
		document.body
	);
}

function DropdownMenuItem({
	children,
	className,
	disabled,
	onClick,
	onMouseDown,
	onTrailingAction,
	trailingAction,
	trailingActionLabel,
	inset,
	title,
	role,
	ariaChecked,
	ariaLabel,
	keepOpenOnClick = false,
}: {
	children: React.ReactNode;
	className?: string;
	disabled?: boolean;
	onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void;
	onMouseDown?: (e: React.MouseEvent) => void;
	onTrailingAction?: () => void;
	trailingAction?: React.ReactNode;
	trailingActionLabel?: string;
	inset?: boolean;
	title?: string;
	role?: React.AriaRole;
	ariaChecked?: boolean;
	ariaLabel?: string;
	keepOpenOnClick?: boolean;
}) {
	const { setOpen } = useDropdownContext();

	const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
		e.stopPropagation();
		if (disabled) return;
		onClick?.(e);
	if (!keepOpenOnClick) setOpen(false);
	};

	const handleMouseDown = (e: React.MouseEvent<HTMLButtonElement>) => {
		e.preventDefault();
		e.stopPropagation();
		if (disabled) return;
		onMouseDown?.(e);
	};

	if (trailingAction) {
		return (
			<div
				className={cn(
					"flex items-center w-full text-sm text-[var(--foreground)] outline-none",
					"cursor-pointer disabled:cursor-not-allowed disabled:opacity-50",
					inset && "pl-8",
					className,
				)}
			>
				<button
					type="button"
					disabled={disabled}
					onClick={handleClick}
					onMouseDown={handleMouseDown}
					title={title}
					className="flex min-w-0 flex-1 items-center gap-2 text-left"
				>
					{children}
				</button>
				<button
					type="button"
					disabled={disabled}
					aria-label={trailingActionLabel}
					title={trailingActionLabel}
					onMouseDown={(event) => {
						event.preventDefault();
						event.stopPropagation();
					}}
					onClick={(event) => {
						event.preventDefault();
						event.stopPropagation();
						if (disabled) return;
						onTrailingAction?.();
						setOpen(false);
					}}
					className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 hover:bg-transparent hover:text-white focus-visible:text-white"
				>
					{trailingAction}
				</button>
			</div>
		);
	}

	return (
		<button
			disabled={disabled}
			role={role}
			aria-checked={ariaChecked}
			aria-label={ariaLabel}
			onClick={handleClick}
			onMouseDown={handleMouseDown}
			title={title}
			className={cn(
				"flex items-center w-full px-3 py-1.5 text-sm text-[var(--foreground)] cursor-pointer outline-none disabled:cursor-not-allowed disabled:opacity-50",
				inset && "pl-8",
				className
			)}
		>
			{children}
		</button>
	);
}

function DropdownMenuLabel({
	children,
	className,
}: {
	children: React.ReactNode;
	className?: string;
}) {
	return (
		<div className={cn("px-3 py-1.5 text-xs font-medium text-[var(--muted-foreground)]", className)}>
			{children}
		</div>
	);
}

function DropdownMenuSeparator() {
	return <div role="separator" aria-hidden="true" className={POPUP_SEPARATOR_CLASS} />;
}

// Sub Menu
interface DropdownMenuSubProps {
	children: React.ReactNode;
}

function DropdownMenuSub({ children }: DropdownMenuSubProps) {
	return <div className="relative">{children}</div>;
}

interface DropdownMenuSubTriggerProps {
	children: React.ReactNode;
	className?: string;
	inset?: boolean;
}

function DropdownMenuSubTrigger({ children, className, inset }: DropdownMenuSubTriggerProps) {
	const [isOpen, setIsOpen] = React.useState(false);

	return (
		<div className="relative">
			<button
				onClick={() => setIsOpen(!isOpen)}
				className={cn(
					"flex items-center w-full px-3 py-1.5 text-sm text-[var(--foreground)] hover:bg-[var(--hover-bg)] cursor-pointer outline-none",
					inset && "pl-8",
					className
				)}
			>
				{children}
			</button>
			{isOpen && (
				<div className="absolute left-full ml-1 top-0 z-[151] min-w-[160px] bg-[var(--card)] border border-[var(--border-popup)] rounded-lg shadow-lg py-1">
					{/* This would need children passed differently - simplified for now */}
				</div>
			)}
		</div>
	);
}

function DropdownMenuSubContent({
	children,
	className,
}: {
	children: React.ReactNode;
	className?: string;
}) {
	return (
		<div
			data-flowix-surface="popover"
			className={cn(
				"absolute left-full ml-1 top-0 z-[151] min-w-[160px] bg-[var(--card)] border border-[var(--border-popup)] rounded-lg shadow-lg py-1",
				className
			)}
		>
			{children}
		</div>
	);
}

export {
	DropdownMenu,
	DropdownMenuTrigger,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuSub,
	DropdownMenuSubTrigger,
	DropdownMenuSubContent,
	DropdownMenuContext,
	useDropdownContext,
};
