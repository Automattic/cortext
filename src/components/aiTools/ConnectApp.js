import {
	Button,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHeading as Heading,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
} from '@wordpress/components';
import { useInstanceId } from '@wordpress/compose';
import { useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { copy } from '@wordpress/icons';

import AppIcon from './AppIcon';
import configurationFor from './configurationFor';
import CopyButton from './CopyButton';

import './ConnectApp.scss';

// Only the ones somebody has connected and seen working.
const APPS = [
	{
		id: 'claude',
		name: 'Claude Code',
		commandFor: ( command ) =>
			`claude mcp add --scope user cortext -- ${ command }`,
	},
	{
		id: 'codex',
		name: 'Codex',
		commandFor: ( command ) => `codex mcp add cortext -- ${ command }`,
	},
	{ id: 'other', name: __( 'Another app', 'cortext' ) },
];

function Step( { app, command } ) {
	const [ isShown, setIsShown ] = useState( false );
	const id = useInstanceId( Step, 'cortext-ai-setup' );
	const value = app.commandFor?.( command ) ?? configurationFor( command );

	let show = app.commandFor
		? __( 'Show command', 'cortext' )
		: __( 'Show settings', 'cortext' );
	if ( isShown ) {
		show = app.commandFor
			? __( 'Hide command', 'cortext' )
			: __( 'Hide settings', 'cortext' );
	}

	return (
		<div className="cortext-ai-connect__step">
			<Heading level={ 3 }>
				{ app.commandFor
					? __( 'Paste one command in Terminal', 'cortext' )
					: __( 'Add Cortext to the app’s settings', 'cortext' ) }
			</Heading>
			<Text
				className="cortext-experiments-pane__description"
				variant="muted"
			>
				{ app.commandFor
					? sprintf(
							/* translators: %s: name of an app. */
							__(
								'It tells %s where to find Cortext. You only do this once.',
								'cortext'
							),
							app.name
					  )
					: __(
							'Look for its MCP servers and paste this there. If that file isn’t empty, add it to what’s already in it. Then quit the app and open it again.',
							'cortext'
					  ) }
			</Text>
			<div className="cortext-ai-connect__actions">
				<CopyButton value={ value } variant="primary" icon={ copy }>
					{ app.commandFor
						? __( 'Copy command', 'cortext' )
						: __( 'Copy settings', 'cortext' ) }
				</CopyButton>
				<Button
					variant="tertiary"
					aria-expanded={ isShown }
					aria-controls={ id }
					onClick={ () => setIsShown( ! isShown ) }
				>
					{ show }
				</Button>
			</div>
			<pre id={ id } hidden={ ! isShown }>
				{ value }
			</pre>
		</div>
	);
}

// How to connect an app on this computer. What comes next goes inside.
export default function ConnectApp( { command, children } ) {
	const [ app, setApp ] = useState( APPS[ 0 ] );
	const name = useInstanceId( ConnectApp, 'cortext-ai-app' );

	return (
		<div className="cortext-ai-connect">
			<fieldset className="cortext-ai-connect__apps">
				<legend className="screen-reader-text">
					{ __( 'App to connect', 'cortext' ) }
				</legend>
				{ APPS.map( ( option ) => (
					<label
						key={ option.id }
						htmlFor={ `${ name }-${ option.id }` }
					>
						<input
							id={ `${ name }-${ option.id }` }
							type="radio"
							name={ name }
							checked={ option === app }
							onChange={ () => setApp( option ) }
						/>
						<AppIcon app={ option.id } />
						{ option.name }
					</label>
				) ) }
			</fieldset>
			<Step key={ app.id } app={ app } command={ command } />
			{ children?.( app ) }
		</div>
	);
}
