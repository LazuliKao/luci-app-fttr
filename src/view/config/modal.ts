// SPDX-License-Identifier: Apache-2.0

export type ModalGridSection = LuCI.form.GridSection & {
	handleAdd(event: Event | null, name?: string): Promise<void>;
	handleModalSave?(modalMap: LuCI.form.Map | null, ev: Event | null): Promise<void>;
	handleModalCancel?(modalMap: LuCI.form.Map | null, ev: Event | null, isSaving?: boolean): Promise<void>;
	getPreviousModalMap?(): Element | null;
};

type MapWithAdded = LuCI.form.Map & { addedSection?: string };

export interface GridModalContext {
	/** The section ID created by handleAdd(), if this modal was opened to add a new row. */
	addedSection?: string;
	modalMap: LuCI.form.Map | null;
	ev: Event | null;
}

export interface GridModalHooks {
	/** Called after a modal save commits and closes (native handleModalCancel with isSaving === true). */
	onSave?: (context: GridModalContext) => void | Promise<void>;
	/** Called after a modal is dismissed without saving (native handleModalCancel with falsy isSaving). */
	onCancel?: (context: GridModalContext) => void | Promise<void>;
}

function addedSectionFor(grid: ModalGridSection): string | undefined {
	const prevNode = typeof grid.getPreviousModalMap === "function" ? grid.getPreviousModalMap() : null;
	const dom = (L as unknown as { dom?: { findClassInstance?: (node: Element | null) => MapWithAdded | null } }).dom;
	const prevMap = (prevNode && dom?.findClassInstance?.(prevNode)) || (grid.map as MapWithAdded);
	return prevMap?.addedSection;
}

/**
 * Observe LuCI GridSection modal save/cancel without altering the native
 * (modalMap, ev, isSaving) calling convention.
 *
 * In LuCI's form.js, GridSection.handleModalSave(modalMap, ev) validates and
 * saves the modal map, then calls handleModalCancel(modalMap, ev, true).
 * Dropping `isSaving` causes native handleModalCancel to treat a Save as a
 * Cancel and delete `prevMap.addedSection`.
 */
export function observeGridModal(grid: LuCI.form.GridSection, hooks: GridModalHooks): void {
	const target = grid as ModalGridSection;
	const origCancel = target.handleModalCancel;
	if (typeof origCancel !== "function") return;

	target.handleModalCancel = function (
		this: ModalGridSection,
		...args: [modalMap: LuCI.form.Map | null, ev: Event | null, isSaving?: boolean]
	): Promise<void> {
		const [modalMap, ev, isSaving] = args;
		const addedSection = addedSectionFor(this);
		return Promise.resolve(origCancel.apply(this, args)).then(() => {
			const context: GridModalContext = { addedSection, modalMap, ev };
			return isSaving ? hooks.onSave?.(context) : hooks.onCancel?.(context);
		});
	};
}

/**
 * Start a native GridSection add flow, letting LuCI own `addedSection`
 * creation and automatic cleanup on Cancel.
 */
export function addGridItem(grid: LuCI.form.GridSection, event: Event | null = null, name?: string): Promise<void> {
	return (grid as ModalGridSection).handleAdd(event, name);
}
