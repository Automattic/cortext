// System variables PHP needs to start and find a temporary folder.
const PASSED_THROUGH = [ 'PATH', 'SYSTEMROOT', 'TEMP', 'TMP', 'TMPDIR' ];

// wp-cli runs WordPress and plugin code. Give it only what it needs, so it never
// sees the build's secrets or loads the user's own wp-cli config and packages.
export function wpCliEnv( home, env = process.env ) {
	return {
		...Object.fromEntries(
			Object.entries( env ).filter( ( [ name ] ) =>
				PASSED_THROUGH.includes( name.toUpperCase() )
			)
		),
		HOME: home,
		CORTEXT_DESKTOP_RUNTIME_ORIGIN: 'http://127.0.0.1:1',
	};
}
