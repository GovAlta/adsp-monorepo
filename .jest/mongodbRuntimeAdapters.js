// clean-code-ignore: RULE-19 Jest module stub, not application code
// The mongodb driver loads its os adapter with a native import(), which Jest's module sandbox rejects. The driver
// hides that error and sends an empty handshake, so every connection fails. Resolve the adapter with require instead.
exports.resolveRuntimeAdapters = async (options) => ({ os: options.runtimeAdapters?.os ?? require('os') });
