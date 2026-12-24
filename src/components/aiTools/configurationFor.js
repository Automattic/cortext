// The desktop app gives the command as quoted parts.
const partsOf = ( command ) =>
	[ ...command.matchAll( /"([^"]*)"/g ) ].map( ( [ , part ] ) => part );

// Most AI tools list their local MCP servers in a JSON file with this shape.
export default function configurationFor( command ) {
	const [ program, ...args ] = partsOf( command );
	return JSON.stringify(
		{ mcpServers: { cortext: { command: program, args } } },
		null,
		2
	);
}
