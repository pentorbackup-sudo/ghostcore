// Coordinates the existing updater with the application's shutdown sequence.
function createUpdateInstaller({ publishInstalling, prepareForQuit, install, setCloseAllowed, closeWindow = () => {}, onError, pause = () => Promise.resolve() }) {
  let pending = null;
  return {
    start() {
      if (pending) return pending;
      pending = Promise.resolve().then(async () => {
        publishInstalling();
        await pause();
        await prepareForQuit();
        setCloseAllowed(true);
        closeWindow();
        install();
        return true;
      }).catch(error => {
        pending = null;
        setCloseAllowed(false);
        onError(error);
        return false;
      });
      return pending;
    },
    fail(error) {
      pending = null;
      setCloseAllowed(false);
      onError(error);
    },
  };
}

module.exports = { createUpdateInstaller };
