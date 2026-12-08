const { execFileSync } = require( 'child_process' );

// electron-builder calls this for each .exe it packages. Its own Azure support
// needs a .NET SDK on the agent, so sign with the tools that
// setup_azure_trusted_signing.ps1 downloads and exports.
module.exports = function sign( { path: file } ) {
	const {
		SIGNTOOL_PATH,
		AZURE_CODE_SIGNING_DLIB,
		AZURE_METADATA_JSON,
		AZURE_TIMESTAMP_SERVER,
	} = process.env;

	execFileSync(
		SIGNTOOL_PATH,
		[
			'sign',
			'/v',
			// Without it, Azure failures collapse to a generic SignTool error.
			'/debug',
			'/fd',
			'SHA256',
			'/tr',
			AZURE_TIMESTAMP_SERVER,
			'/td',
			'SHA256',
			'/dlib',
			AZURE_CODE_SIGNING_DLIB,
			'/dmdf',
			AZURE_METADATA_JSON,
			file,
		],
		{ stdio: 'inherit' }
	);
};
