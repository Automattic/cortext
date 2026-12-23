import { useNavigate } from '@tanstack/react-router';
import {
	Button,
	RadioControl,
	Spinner,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHeading as Heading,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControl as ToggleGroupControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControlOption as ToggleGroupControlOption,
} from '@wordpress/components';
import { useState } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';

import useAiActivity, {
	askingSession,
	clearActivity,
	hideFromAi,
	removeConnection,
	updateConnection,
} from '../../hooks/useAiActivity';
import Badge from '../Badge';
import AiApproval, { AiToolMaker } from './AiApproval';
import AiDocumentPicker from './AiDocumentPicker';
import AiSession from './AiSession';
import configurationFor from './configurationFor';
import CopyField from './CopyField';
import { toolName } from './toolNames';

import './AiActivity.scss';

const STATES = {
	paused: () => __( 'Paused', 'cortext' ),
	blocked: () => __( 'Not allowed', 'cortext' ),
	waiting: () => __( 'Asks each time', 'cortext' ),
};

function setupFor( tool, command ) {
	switch ( tool ) {
		case 'claude':
			return {
				value: `claude mcp add --scope user cortext -- ${ command }`,
				help: __( 'Paste it in Terminal.', 'cortext' ),
			};
		case 'claude-desktop':
			return {
				value: configurationFor( command ),
				action: __( 'Copy for Claude Desktop', 'cortext' ),
				help: __(
					'In Claude’s settings, open Developer, choose Edit Config and paste it in that file. If the file isn’t empty, add it to what’s there. Then quit Claude and open it again.',
					'cortext'
				),
			};
		case 'codex':
			return {
				value: `codex mcp add cortext -- ${ command }`,
				help: __( 'Paste it in Terminal.', 'cortext' ),
			};
		case 'cursor':
			return {
				value: configurationFor( command ),
				help: __(
					'Add it to the file .cursor/mcp.json in your home folder.',
					'cortext'
				),
			};
		default:
			return {
				value: configurationFor( command ),
				help: __(
					'Add it wherever your tool lists its local MCP servers.',
					'cortext'
				),
			};
	}
}

function reachOf( { isLimited, roots } ) {
	if ( ! isLimited ) {
		return __( 'Can read everything, except what you hide', 'cortext' );
	}
	if ( roots.length === 0 ) {
		return __( 'Can’t read anything until you choose', 'cortext' );
	}
	return sprintf(
		/* translators: %d: number of documents. */
		_n(
			'Can read %d document and what’s inside',
			'Can read %d documents and what’s inside',
			roots.length,
			'cortext'
		),
		roots.length
	);
}

function Connection( { connection } ) {
	const [ isChoosing, setIsChoosing ] = useState( false );
	const { id, state, roots, isLimited } = connection;
	const name = toolName( connection );
	const rootIds = roots.map( ( root ) => root.id );
	const setRoots = ( ids ) => updateConnection( id, { roots: ids } );
	const isAllowed = state === 'allowed';
	return (
		<li>
			<div className="cortext-ai-connection">
				<div className="cortext-ai-connection__text">
					<strong>{ name }</strong>{ ' ' }
					{ ! isAllowed ? (
						<Badge>{ STATES[ state ]() }</Badge>
					) : null }
					<span>
						<AiToolMaker connection={ connection } />
					</span>
					<span>{ reachOf( connection ) }</span>
				</div>
				<Button
					variant="tertiary"
					size="compact"
					aria-expanded={ isChoosing }
					aria-label={ sprintf(
						/* translators: %s: AI tool. */
						__( 'Choose documents for %s', 'cortext' ),
						name
					) }
					onClick={ () => setIsChoosing( ! isChoosing ) }
				>
					{ isChoosing
						? __( 'Done', 'cortext' )
						: __( 'Choose documents', 'cortext' ) }
				</Button>
				<Button
					variant="tertiary"
					size="compact"
					aria-label={
						isAllowed
							? sprintf(
									/* translators: %s: AI tool. */
									__( 'Pause %s', 'cortext' ),
									name
							  )
							: sprintf(
									/* translators: %s: AI tool. */
									__( 'Allow %s', 'cortext' ),
									name
							  )
					}
					onClick={ () =>
						updateConnection( id, {
							state: isAllowed ? 'paused' : 'allowed',
						} )
					}
				>
					{ isAllowed
						? __( 'Pause', 'cortext' )
						: __( 'Allow', 'cortext' ) }
				</Button>
				<Button
					variant="tertiary"
					size="compact"
					isDestructive
					aria-label={ sprintf(
						/* translators: %s: AI tool. */
						__( 'Remove %s', 'cortext' ),
						name
					) }
					onClick={ () => removeConnection( id ) }
				>
					{ __( 'Remove', 'cortext' ) }
				</Button>
			</div>
			{ isChoosing ? (
				<div className="cortext-ai-connection__choice">
					<RadioControl
						label={ __( 'What it can read', 'cortext' ) }
						selected={ isLimited ? 'chosen' : 'all' }
						options={ [
							{
								value: 'all',
								label: __(
									'Everything, except what you hide',
									'cortext'
								),
							},
							{
								value: 'chosen',
								label: __(
									'Only the documents you choose',
									'cortext'
								),
							},
						] }
						onChange={ ( value ) =>
							setRoots( value === 'all' ? null : [] )
						}
					/>
					{ isLimited ? (
						<AiDocumentPicker
							label={ __( 'Documents it can read', 'cortext' ) }
							documents={ roots }
							onAdd={ ( root ) =>
								setRoots( [ ...rootIds, root ] )
							}
							onRemove={ ( root ) =>
								setRoots(
									rootIds.filter( ( item ) => item !== root )
								)
							}
						/>
					) : null }
				</div>
			) : null }
		</li>
	);
}

function Section( { title, description, children } ) {
	return (
		<section className="cortext-experiments-pane__group">
			<div>
				<Heading level={ 3 }>{ title }</Heading>
				{ description ? (
					<Text
						className="cortext-experiments-pane__description"
						variant="muted"
					>
						{ description }
					</Text>
				) : null }
			</div>
			{ children }
		</section>
	);
}

// AI tools on this computer: how to connect one, what each can read, and what
// they read.
export default function AiToolsDesktop( { command } ) {
	const activity = useAiActivity();
	const navigate = useNavigate();
	const [ tool, setTool ] = useState( 'claude' );
	if ( ! activity ) {
		return <Spinner />;
	}
	const { sessions, hidden, now } = activity;
	// A tool that can't be recognized again is only of use while it runs.
	const connections = activity.connections.filter(
		( { id, isKnown } ) =>
			isKnown ||
			sessions.some(
				( session ) => session.connection === id && session.isRunning
			)
	);
	const setup = setupFor( tool, command );
	const waiting = connections.filter( ( connection ) =>
		askingSession( connection, sessions )
	);
	const open = ( id ) =>
		navigate( { to: '/$', params: { _splat: String( id ) } } );

	return (
		<>
			{ waiting.map( ( connection ) => (
				<AiApproval
					key={ connection.id }
					connection={ connection }
					session={ askingSession( connection, sessions ) }
					hiddenCount={ hidden.length }
				/>
			) ) }
			<Section
				title={ __( 'Connect a tool', 'cortext' ) }
				description={ __(
					'Then ask it about one of your documents. Cortext will ask you before it reads anything.',
					'cortext'
				) }
			>
				<ToggleGroupControl
					label={ __( 'Tool', 'cortext' ) }
					hideLabelFromVision
					value={ tool }
					onChange={ setTool }
					isBlock
					__next40pxDefaultSize
					__nextHasNoMarginBottom
				>
					<ToggleGroupControlOption
						value="claude"
						label="Claude Code"
					/>
					<ToggleGroupControlOption
						value="claude-desktop"
						label="Claude Desktop"
					/>
					<ToggleGroupControlOption value="codex" label="Codex" />
					<ToggleGroupControlOption value="cursor" label="Cursor" />
					<ToggleGroupControlOption
						value="other"
						label={ __( 'Another one', 'cortext' ) }
					/>
				</ToggleGroupControl>
				<CopyField
					key={ tool }
					label={
						tool === 'claude' || tool === 'codex'
							? __( 'Command', 'cortext' )
							: __( 'Configuration', 'cortext' )
					}
					{ ...setup }
				/>
			</Section>
			<Section
				title={ __( 'Your tools', 'cortext' ) }
				description={
					connections.length === 0
						? __( 'No tool has connected yet.', 'cortext' )
						: null
				}
			>
				{ connections.length > 0 ? (
					<ul className="cortext-ai-tools-pane__others cortext-ai-connections">
						{ connections.map( ( connection ) => (
							<Connection
								key={ connection.id }
								connection={ connection }
							/>
						) ) }
					</ul>
				) : null }
			</Section>
			<Section
				title={ __( 'Hidden from AI tools', 'cortext' ) }
				description={ __(
					'No tool can find or read these documents, or the ones inside them.',
					'cortext'
				) }
			>
				<AiDocumentPicker
					label={ __( 'Hide a document', 'cortext' ) }
					documents={ hidden }
					onAdd={ ( id ) => hideFromAi( id, true ) }
					onRemove={ ( id ) => hideFromAi( id, false ) }
				/>
			</Section>
			<Section
				title={ __( 'Activity', 'cortext' ) }
				description={ __(
					'The latest 20 sessions from the last 30 days. It stays on this computer.',
					'cortext'
				) }
			>
				<div className="cortext-ai-sessions">
					{ sessions.map( ( session ) => (
						<AiSession
							key={ session.id }
							session={ session }
							connection={ activity.connections.find(
								( { id } ) => id === session.connection
							) }
							now={ now }
							onOpen={ open }
						/>
					) ) }
				</div>
				{ sessions.length > 0 ? (
					<div>
						<Button
							variant="secondary"
							size="compact"
							onClick={ clearActivity }
						>
							{ __( 'Clear activity', 'cortext' ) }
						</Button>
					</div>
				) : null }
			</Section>
		</>
	);
}
