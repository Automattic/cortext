import { Button } from '@wordpress/components';
import { __, _n, sprintf } from '@wordpress/i18n';

import { updateConnection, updateSession } from '../../hooks/useAiActivity';
import AiDocumentPicker from './AiDocumentPicker';
import AppIcon from './AppIcon';
import { appOf, toolName } from './toolNames';

// Says where the app comes from. A terminal or an editor can start apps that
// others made, so the company is the program's, not the app's.
export function AiToolMaker( { connection } ) {
	return connection.signer ? (
		<span title={ connection.path }>
			{ sprintf(
				/* translators: %s: company that signed the program. */
				__( 'Started by a program from %s', 'cortext' ),
				connection.signer
			) }
		</span>
	) : (
		<span className="is-unconfirmed">
			{ connection.isKnown
				? sprintf(
						/* translators: %s: path of a program. */
						__(
							'Cortext can’t confirm who made it. It runs from %s',
							'cortext'
						),
						connection.path
				  )
				: __(
						'Cortext can’t tell which program it is, so it has to ask each time.',
						'cortext'
				  ) }
		</span>
	);
}

// The question an app raises the first time it connects. It never takes
// the focus, so typing can't answer it.
export default function AiApproval( {
	connection,
	session,
	hiddenCount,
	onAnswer = () => {},
} ) {
	const name = toolName( connection );
	const { id, roots, isKnown, isLimited } = connection;
	const isMissingChoice = isLimited && roots.length === 0;
	const setRoots = ( ids ) => updateConnection( id, { roots: ids } );
	const rootIds = roots.map( ( root ) => root.id );
	const answer = ( state ) => {
		updateConnection( id, { state } );
		onAnswer();
	};

	let reach = __( 'It can read all your documents.', 'cortext' );
	if ( isLimited ) {
		reach = __( 'It can only read these and what’s inside.', 'cortext' );
	} else if ( hiddenCount > 0 ) {
		reach = sprintf(
			/* translators: %d: number of documents. */
			_n(
				'It can read everything except the %d document you hid.',
				'It can read everything except the %d documents you hid.',
				hiddenCount,
				'cortext'
			),
			hiddenCount
		);
	}

	return (
		<section
			className="cortext-ai-approval"
			aria-labelledby={ `cortext-ai-approval-${ id }` }
		>
			<div className="cortext-ai-approval__app">
				<span className="cortext-ai-tile">
					<AppIcon app={ appOf( connection ) } />
				</span>
				<div>
					<h3 id={ `cortext-ai-approval-${ id }` }>
						{ sprintf(
							/* translators: %s: AI app. */
							__( '%s wants to read your documents', 'cortext' ),
							name
						) }
					</h3>
					<p className="cortext-ai-approval__maker">
						<AiToolMaker connection={ connection } />
						{ session?.folder
							? ` · ${ sprintf(
									/* translators: %s: folder name. */
									__( 'in the folder “%s”', 'cortext' ),
									session.folder
							  ) }`
							: null }
					</p>
				</div>
			</div>
			<p>
				{ reach }{ ' ' }
				{ __(
					'It can’t edit anything. If it uses an online AI service, what it reads leaves this computer.',
					'cortext'
				) }
			</p>
			{ isLimited ? (
				<AiDocumentPicker
					label={ __( 'Documents it can read', 'cortext' ) }
					documents={ roots }
					onAdd={ ( root ) => setRoots( [ ...rootIds, root ] ) }
					onRemove={ ( root ) =>
						setRoots( rootIds.filter( ( item ) => item !== root ) )
					}
				/>
			) : null }
			<div className="cortext-ai-approval__actions">
				<Button
					variant="link"
					onClick={ () => setRoots( isLimited ? null : [] ) }
				>
					{ isLimited
						? __( 'Let it read all of them', 'cortext' )
						: __( 'Choose documents', 'cortext' ) }
				</Button>
				<Button
					variant="tertiary"
					size="compact"
					onClick={ () => answer( 'blocked' ) }
				>
					{ __( 'Don’t allow', 'cortext' ) }
				</Button>
				{ session && isKnown ? (
					<Button
						variant="secondary"
						size="compact"
						disabled={ isMissingChoice }
						accessibleWhenDisabled
						onClick={ () => {
							updateSession( session.id, { once: true } );
							onAnswer();
						} }
					>
						{ __( 'Only this time', 'cortext' ) }
					</Button>
				) : null }
				<Button
					variant="primary"
					size="compact"
					disabled={ isMissingChoice }
					accessibleWhenDisabled
					onClick={ () => answer( 'allowed' ) }
				>
					{ isKnown
						? __( 'Allow', 'cortext' )
						: __( 'Allow this time', 'cortext' ) }
				</Button>
			</div>
		</section>
	);
}
