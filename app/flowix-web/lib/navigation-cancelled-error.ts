/** A refused save/leave is cancellation, not a failed document in a batch. */
export class NavigationCancelledError extends Error {
  /**
   * 取消需要向用户说明（例如离开前保存被拒）。`false` 时是用户主动/竞态取消，
   * 静默回滚即可；`true` 时外壳必须保留失败态并给出提示，否则点击会显得毫无反应。
   */
  readonly notify: boolean;
  constructor(message: string, options: { notify?: boolean } = {}) {
    super(message);
    this.name = 'NavigationCancelledError';
    this.notify = options.notify ?? false;
  }
}
