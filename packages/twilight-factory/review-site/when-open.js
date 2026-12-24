// The site answers one read at a time, so while the review tab is hidden its flags wait and the open tab's reads go
// first. Returns what to call when the flags have changed.
export const whenOpen = ({ onTab, load, show, failed }) => {
  let stale = true;
  const refresh = () => {
    stale = !onTab();
    if (!stale) {
      load().catch(error => {
        stale = true;
        failed(error);
      });
    }
  };
  globalThis.addEventListener('tf:tab', event => {
    if (event.detail !== 'review') {
      return;
    }
    show();
    if (stale) {
      refresh();
    }
  });
  return refresh;
};
