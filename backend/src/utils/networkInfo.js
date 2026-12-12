'use strict';

const os = require('os');

/**
 * Returns non-internal IPv4 addresses for local Wi-Fi testing (Laptop -> Mobile).
 */
function getLocalIPv4Addresses() {
  const interfaces = os.networkInterfaces();
  const addresses = [];

  for (const [name, ifaceList] of Object.entries(interfaces)) {
    if (!Array.isArray(ifaceList)) continue;
    for (const iface of ifaceList) {
      if (iface.family === 'IPv4' && !iface.internal) {
        addresses.push({ interfaceName: name, address: iface.address });
      }
    }
  }

  return addresses;
}

module.exports = { getLocalIPv4Addresses };
