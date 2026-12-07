const { parseArguments: parse, launchOptions, mergeJvmArguments } = require('./launcher-core.node');
function parseArguments(text = '') { return parse(text); }
function instanceLaunchOptions(instance = {}) { return launchOptions(instance.jvmArguments || '', instance.gameArguments || ''); }
module.exports = { parseArguments, instanceLaunchOptions, mergeJvmArguments };
