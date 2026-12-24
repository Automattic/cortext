import apiFetch from '@wordpress/api-fetch';
import {
	Button,
	Notice,
	SelectControl,
	Spinner,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHeading as Heading,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { useViewportMatch } from '@wordpress/compose';
import { useDispatch } from '@wordpress/data';
import { DataViews } from '@wordpress/dataviews/wp';
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { store as noticesStore } from '@wordpress/notices';
import { addQueryArgs } from '@wordpress/url';

import './PeoplePane.scss';

import AccessModal from './AccessModal';
import AddPeopleModal from './AddPeopleModal';
import Badge from './Badge';
import PersonRoleMenu from './PersonRoleMenu';
import { FOLLOW_BLOG, ROLE_NONE, roleLabel } from './peopleRoles';

const ACCESS_IN = 'in';
const ACCESS_EVERYONE = 'everyone';

const ANYONE_WHO_WRITES = 'writers';
const ONLY_ADDED = 'added';

const TABLE_LAYOUT = {
	density: 'compact',
	enableMoving: false,
};

const DEFAULT_LAYOUTS = { table: { layout: TABLE_LAYOUT } };

const DEFAULT_VIEW = {
	type: 'table',
	perPage: 20,
	page: 1,
	search: '',
	sort: { field: 'person', direction: 'asc' },
	filters: [],
	layout: TABLE_LAYOUT,
};

const NOBODY = { people: [], total: 0, totalPages: 0, siteTotal: null };

const CAN_NOTHING = { give: [], seeAccounts: false, invite: false };

function RoleSource( { item } ) {
	if ( item.source === 'site' ) {
		return __( 'Site administrator', 'cortext' );
	}
	const blogRole = item.blogRole || __( 'No role', 'cortext' );
	if ( item.source === 'chosen' ) {
		return (
			<span className="cortext-people-pane__chosen">
				<Badge>{ __( 'Chosen', 'cortext' ) }</Badge>
				<span>
					{ sprintf(
						/* translators: %s: WordPress role */
						__( 'Blog role: %s', 'cortext' ),
						blogRole
					) }
				</span>
			</span>
		);
	}
	if ( item.source === 'notAdded' ) {
		return sprintf(
			/* translators: %s: WordPress role */
			__( 'Blog role: %s', 'cortext' ),
			blogRole
		);
	}
	return sprintf(
		/* translators: %s: WordPress role */
		__( 'From blog role (%s)', 'cortext' ),
		blogRole
	);
}

function paneDescription( { siteTotal, total }, isCounting ) {
	if ( isCounting && siteTotal !== null ) {
		return sprintf(
			/* translators: 1: number of people in Cortext, 2: number of accounts on the site */
			__(
				'%1$d of the %2$d people with an account on this site can open Cortext.',
				'cortext'
			),
			total,
			siteTotal
		);
	}
	return __( 'Who can open Cortext, and with which role.', 'cortext' );
}

/**
 * Who can get into the workspace and with which role. Admins change roles
 * and add people here; everyone else reads names and roles.
 *
 * @param {Object}  props
 * @param {boolean} props.isActive Whether the pane is showing. It stays
 *                                 mounted on every route, so it only asks the
 *                                 server while it shows.
 */
export default function PeoplePane( { isActive } ) {
	const [ view, setView ] = useState( DEFAULT_VIEW );
	const [ access, setAccess ] = useState( ACCESS_IN );
	const [ result, setResult ] = useState( null );
	const [ error, setError ] = useState( null );
	const [ isLoading, setIsLoading ] = useState( false );
	// Bumped to ask for the page again after someone joins or leaves.
	const [ changes, setChanges ] = useState( 0 );
	const [ savingId, setSavingId ] = useState( null );
	const [ isAdding, setIsAdding ] = useState( false );
	const [ isChangingAccess, setIsChangingAccess ] = useState( false );
	const headingRef = useRef( null );
	const isWide = useViewportMatch( 'medium' );
	const { createErrorNotice, createSuccessNotice } =
		useDispatch( noticesStore );

	const { page, perPage, search } = view;
	const order = view.sort?.direction ?? 'asc';
	useEffect( () => {
		if ( ! isActive ) {
			return;
		}
		let isCurrent = true;
		setIsLoading( true );
		apiFetch( {
			path: addQueryArgs( '/cortext/v1/workspace/people', {
				access,
				search: search || undefined,
				order,
				page,
				per_page: perPage,
			} ),
		} )
			.then( ( data ) => {
				if ( isCurrent ) {
					setResult( data );
					setError( null );
				}
			} )
			.catch( ( caught ) => {
				if ( isCurrent ) {
					// Someone who lost access keeps nothing on screen.
					setResult( null );
					setError(
						caught?.message ||
							__( "Couldn't load the people.", 'cortext' )
					);
				}
			} )
			.finally( () => {
				if ( isCurrent ) {
					setIsLoading( false );
				}
			} );
		return () => {
			isCurrent = false;
		};
	}, [ isActive, access, search, order, page, perPage, changes ] );

	const changeRole = useCallback(
		async ( item, role, { isUndo = false } = {} ) => {
			const { id, name } = item.person;
			setSavingId( id );
			try {
				const next = await apiFetch( {
					path: `/cortext/v1/workspace/people/${ id }`,
					method: 'PUT',
					data: { role },
				} );
				setResult( ( current ) =>
					current
						? {
								...current,
								people: current.people.map( ( other ) =>
									other.person.id === id ? next : other
								),
						  }
						: current
				);
				const left = next.role === ROLE_NONE;
				if ( left || isUndo || item.role === ROLE_NONE ) {
					setChanges( ( n ) => n + 1 );
				}
				if ( left && access === ACCESS_IN ) {
					// Their row goes, and the button that had the focus.
					headingRef.current?.focus();
				}
				createSuccessNotice(
					left
						? sprintf(
								/* translators: %s: person's name */
								__(
									"%s can't open Cortext anymore. Their blog role is the same.",
									'cortext'
								),
								name
						  )
						: sprintf(
								/* translators: 1: person's name, 2: role */
								__( '%1$s: %2$s in Cortext.', 'cortext' ),
								name,
								roleLabel( next.role )
						  ),
					{
						type: 'snackbar',
						id: 'cortext-person-role',
						actions: isUndo
							? []
							: [
									{
										label: __( 'Undo', 'cortext' ),
										onClick: () =>
											changeRole(
												next,
												item.source === 'chosen'
													? item.role
													: FOLLOW_BLOG,
												{ isUndo: true }
											),
									},
							  ],
					}
				);
			} catch ( caught ) {
				createErrorNotice(
					caught?.message ||
						__( "Couldn't change the role.", 'cortext' ),
					{ type: 'snackbar', id: 'cortext-person-role' }
				);
			} finally {
				setSavingId( null );
			}
		},
		[ access, createErrorNotice, createSuccessNotice ]
	);

	const onAdded = useCallback(
		( item, isInvited ) => {
			setIsAdding( false );
			setChanges( ( n ) => n + 1 );
			const { name } = item.person;
			if ( isInvited && ! item.emailSent ) {
				createErrorNotice(
					sprintf(
						/* translators: %s: person's name */
						__(
							"%s has an account now, but the email couldn't be sent. They can use “Lost your password?” on the login screen.",
							'cortext'
						),
						name
					),
					{
						type: 'snackbar',
						id: 'cortext-person-role',
						explicitDismiss: true,
					}
				);
				return;
			}
			createSuccessNotice(
				isInvited
					? sprintf(
							/* translators: 1: person's name, 2: role */
							__( 'Invited %1$s: %2$s in Cortext.', 'cortext' ),
							name,
							roleLabel( item.role )
					  )
					: sprintf(
							/* translators: 1: person's name, 2: role */
							__( '%1$s: %2$s in Cortext.', 'cortext' ),
							name,
							roleLabel( item.role )
					  ),
				{ type: 'snackbar', id: 'cortext-person-role' }
			);
		},
		[ createErrorNotice, createSuccessNotice ]
	);

	const onAccessChanged = useCallback(
		( next ) => {
			setIsChangingAccess( false );
			setResult( ( current ) =>
				current ? { ...current, onlyAdded: next } : current
			);
			setChanges( ( n ) => n + 1 );
			createSuccessNotice(
				next
					? __( 'Only people you add can open Cortext.', 'cortext' )
					: __(
							'Everyone who can write on the site can open Cortext.',
							'cortext'
					  ),
				{ type: 'snackbar', id: 'cortext-person-role' }
			);
		},
		[ createSuccessNotice ]
	);

	const { people, totalPages, total, siteTotal } = result ?? NOBODY;
	const can = result?.can ?? CAN_NOTHING;
	// Null for people who can't change it.
	const onlyAdded = result?.onlyAdded ?? null;
	const isManaging = can.give.length > 0;

	const fields = useMemo(
		() => [
			{
				id: 'person',
				label: __( 'Person', 'cortext' ),
				enableHiding: false,
				enableGlobalSearch: true,
				getValue: ( { item } ) => item.person.name,
				render: ( { item } ) => (
					<span className="cortext-people-pane__person">
						<span className="cortext-people-pane__name">
							{ item.isYou
								? sprintf(
										/* translators: %s: your name */
										__( '%s (you)', 'cortext' ),
										item.person.name
								  )
								: item.person.name }
						</span>
						{ item.person.email && (
							<span className="cortext-people-pane__muted">
								{ item.person.email }
							</span>
						) }
						{ isManaging && ! isWide && (
							<span className="cortext-people-pane__muted">
								<RoleSource item={ item } />
							</span>
						) }
					</span>
				),
			},
			{
				id: 'role',
				label: isWide
					? __( 'Cortext role', 'cortext' )
					: __( 'Role', 'cortext' ),
				enableHiding: false,
				enableSorting: false,
				getValue: ( { item } ) => item.role,
				render: ( { item } ) =>
					item.canChange ? (
						<PersonRoleMenu
							item={ item }
							give={ can.give }
							isBlogRoleIgnored={ onlyAdded === true }
							isBusy={ savingId === item.person.id }
							onChange={ ( role ) => {
								const isSame =
									role === item.role &&
									item.source === 'chosen';
								if ( ! isSame ) {
									changeRole( item, role );
								}
							} }
						/>
					) : (
						<span className="cortext-people-pane__fixed-role">
							{ roleLabel( item.role ) }
						</span>
					),
			},
			{
				id: 'source',
				label: __( 'Comes from', 'cortext' ),
				enableHiding: false,
				enableSorting: false,
				getValue: ( { item } ) => item.source,
				render: ( { item } ) => (
					<span className="cortext-people-pane__muted">
						<RoleSource item={ item } />
					</span>
				),
			},
		],
		[ isManaging, isWide, can.give, onlyAdded, savingId, changeRole ]
	);
	const shownView = useMemo(
		() => ( {
			...view,
			fields:
				isManaging && isWide
					? [ 'person', 'role', 'source' ]
					: [ 'person', 'role' ],
		} ),
		[ view, isManaging, isWide ]
	);

	return (
		<VStack
			className="cortext-people-pane"
			spacing={ 5 }
			justify="flex-start"
		>
			<div className="cortext-people-pane__header">
				<VStack spacing={ 1 }>
					<Heading level={ 2 } ref={ headingRef } tabIndex={ -1 }>
						{ __( 'People', 'cortext' ) }
					</Heading>
					<Text
						className="cortext-people-pane__description"
						variant="muted"
					>
						{ paneDescription(
							{ siteTotal, total },
							access === ACCESS_IN && ! search
						) }
					</Text>
				</VStack>
				{ ( can.seeAccounts || can.invite ) && (
					<Button
						variant="primary"
						onClick={ () => setIsAdding( true ) }
						__next40pxDefaultSize
					>
						{ __( 'Add people', 'cortext' ) }
					</Button>
				) }
			</div>
			{ error && (
				<Notice status="error" isDismissible={ false }>
					{ error }
				</Notice>
			) }
			{ ! result && ! error && <Spinner /> }
			{ onlyAdded !== null && (
				<SelectControl
					className="cortext-people-pane__who"
					label={ __( 'Who can open Cortext', 'cortext' ) }
					value={ onlyAdded ? ONLY_ADDED : ANYONE_WHO_WRITES }
					options={ [
						{
							value: ANYONE_WHO_WRITES,
							label: __(
								'Everyone who can write on the site',
								'cortext'
							),
						},
						{
							value: ONLY_ADDED,
							label: __( 'Only people you add', 'cortext' ),
						},
					] }
					help={
						onlyAdded
							? __(
									"People's role on the site doesn't let them in. Site administrators always get in.",
									'cortext'
							  )
							: __(
									'Anyone who can publish on the site gets in, unless you choose something else for them here.',
									'cortext'
							  )
					}
					// The modal asks before anything changes.
					onChange={ () => setIsChangingAccess( true ) }
					__next40pxDefaultSize
					__nextHasNoMarginBottom
				/>
			) }
			{ result && (
				<DataViews
					data={ people }
					fields={ fields }
					view={ shownView }
					onChangeView={ setView }
					paginationInfo={ { totalItems: total, totalPages } }
					defaultLayouts={ DEFAULT_LAYOUTS }
					getItemId={ ( item ) => String( item.person.id ) }
					isLoading={ isLoading }
					searchLabel={
						can.seeAccounts
							? __( 'Search by name or email', 'cortext' )
							: __( 'Search by name', 'cortext' )
					}
					header={
						can.seeAccounts && (
							<SelectControl
								className="cortext-people-pane__access"
								label={ __( 'Show', 'cortext' ) }
								hideLabelFromVision
								value={ access }
								options={ [
									{
										value: ACCESS_IN,
										label: __( 'Can get in', 'cortext' ),
									},
									{
										value: ACCESS_EVERYONE,
										label: __(
											'Everyone on the site',
											'cortext'
										),
									},
								] }
								onChange={ ( value ) => {
									setAccess( value );
									setView( ( current ) => ( {
										...current,
										page: 1,
									} ) );
								} }
								size="compact"
								__nextHasNoMarginBottom
							/>
						)
					}
					empty={
						<Text variant="muted">
							{ __( 'Nobody matches.', 'cortext' ) }
						</Text>
					}
				/>
			) }
			{ isChangingAccess && (
				<AccessModal
					onlyAdded={ ! onlyAdded }
					onClose={ () => setIsChangingAccess( false ) }
					onChanged={ onAccessChanged }
				/>
			) }
			{ isAdding && (
				<AddPeopleModal
					can={ can }
					onClose={ () => setIsAdding( false ) }
					onAdded={ onAdded }
				/>
			) }
		</VStack>
	);
}
