const { build } = require( './package.json' );

module.exports = {
	...build,
	// electron-builder downloads its own copy of Electron. Check it against the
	// hashes in the electron package, which the lockfile pins. By default it uses
	// a hash file from the same server as the download.
	electronDownload: {
		// electron-builder ignores `checksums` unless `force` is here too, and
		// drops them if `mirrorOptions` is.
		force: false,
		checksums: require( 'electron/checksums.json' ),
	},
};
