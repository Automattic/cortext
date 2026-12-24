import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import { useViewportMatch } from '@wordpress/compose';
import { dispatch, select } from '@wordpress/data';
import { store as noticesStore } from '@wordpress/notices';

import PeoplePane from '../../../src/components/PeoplePane';

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

jest.mock( '@wordpress/compose', () => ( {
	...jest.requireActual( '@wordpress/compose' ),
	useViewportMatch: jest.fn( () => true ),
	useDebounce: ( callback ) => callback,
} ) );

// The table and the menus measure themselves, which jsdom can't.
beforeAll( () => {
	window.ResizeObserver = class {
		observe() {}
		unobserve() {}
		disconnect() {}
	};
} );

const ADMIN_CAN = {
	give: [ 'none', 'author', 'editor', 'admin' ],
	seeAccounts: true,
	invite: true,
};

function member( id, name, props = {} ) {
	return {
		person: { id, name, email: `${ name.toLowerCase() }@example.com` },
		isYou: false,
		role: 'author',
		source: 'blog',
		blogRole: 'Author',
		fromBlog: 'author',
		canChange: true,
		...props,
	};
}

const MARTA = member( 1, 'Marta', {
	isYou: true,
	role: 'admin',
	source: 'site',
	blogRole: 'Administrator',
	fromBlog: 'admin',
	canChange: false,
} );
const PABLO = member( 2, 'Pablo' );
const LUIS = member( 3, 'Luis', {
	source: 'chosen',
	blogRole: 'Subscriber',
	fromBlog: 'none',
} );
const ZOE = member( 4, 'Zoe', {
	role: 'none',
	blogRole: 'Subscriber',
	fromBlog: 'none',
} );

let people;
let can;
let onlyAdded;
let affected;
let changeResponse;

function respond( { path, method, data } ) {
	if ( method === 'PUT' || method === 'POST' ) {
		return changeResponse( { path, method, data } );
	}
	if ( path === '/cortext/v1/workspace/access' ) {
		return Promise.resolve( affected );
	}
	const params = new URLSearchParams( path.split( '?' )[ 1 ] );
	const search = ( params.get( 'search' ) ?? '' ).toLowerCase();
	const found = people.filter(
		( { person, role } ) =>
			( params.get( 'access' ) === 'everyone' || role !== 'none' ) &&
			`${ person.name } ${ person.email }`
				.toLowerCase()
				.includes( search )
	);
	return Promise.resolve( {
		people: found,
		total: found.length,
		totalPages: 1,
		siteTotal: can.seeAccounts ? people.length : null,
		can,
		onlyAdded,
	} );
}

function requests( method ) {
	return apiFetch.mock.calls
		.map( ( [ options ] ) => options )
		.filter( ( options ) => options.method === method );
}

async function renderPane() {
	const view = render( <PeoplePane isActive /> );
	await screen.findByRole( 'table' );
	return view;
}

function snackbars() {
	return select( noticesStore ).getNotices();
}

beforeEach( async () => {
	people = [ LUIS, MARTA, PABLO, ZOE ];
	can = ADMIN_CAN;
	onlyAdded = false;
	affected = {
		people: [ { person: { id: 2, name: 'Pablo' }, role: 'author' } ],
		total: 1,
	};
	changeResponse = jest.fn();
	apiFetch.mockReset();
	apiFetch.mockImplementation( respond );
	useViewportMatch.mockReturnValue( true );
	await act( async () => {
		await dispatch( noticesStore ).removeAllNotices( 'snackbar' );
	} );
} );

describe( 'PeoplePane', () => {
	it( 'asks for nothing until it shows', () => {
		render( <PeoplePane isActive={ false } /> );
		expect( apiFetch ).not.toHaveBeenCalled();
	} );

	it( 'shows who can get in, their role and where it comes from', async () => {
		await renderPane();

		expect( screen.queryByText( 'Zoe' ) ).not.toBeInTheDocument();
		expect( screen.getByText( 'Site administrator' ) ).toBeInTheDocument();
		expect(
			screen.getByText( 'From blog role (Author)' )
		).toBeInTheDocument();
		expect( screen.getByText( 'Chosen' ) ).toBeInTheDocument();
		expect(
			screen.getByText( 'Blog role: Subscriber' )
		).toBeInTheDocument();
		// Your own role can't change.
		expect( screen.getByText( 'Marta (you)' ) ).toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: /Role of Marta/ } )
		).not.toBeInTheDocument();
	} );

	it( 'gives readers names and roles, without controls', async () => {
		can = { give: [], seeAccounts: false, invite: false };
		onlyAdded = null;
		people = [ 'Luis', 'Marta' ].map( ( name, index ) => ( {
			person: { id: index + 1, name },
			isYou: false,
			role: 'editor',
		} ) );
		await renderPane();

		expect( screen.getAllByText( 'Editor' ) ).toHaveLength( 2 );
		expect(
			screen.queryByRole( 'button', { name: 'Add people' } )
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: /Role of/ } )
		).not.toBeInTheDocument();
		expect( screen.queryByText( 'Comes from' ) ).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'combobox', { name: 'Show' } )
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'combobox', { name: 'Who can open Cortext' } )
		).not.toBeInTheDocument();
	} );

	it( 'removes someone with No access and can undo it', async () => {
		await renderPane();
		changeResponse.mockImplementation( ( { data } ) => {
			const next = {
				...PABLO,
				role: data.role === 'none' ? 'none' : 'author',
				source: data.role === 'blog' ? 'blog' : 'chosen',
			};
			people = [ LUIS, MARTA, next ];
			return Promise.resolve( next );
		} );

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Role of Pablo: Author' } )
		);
		fireEvent.click(
			await screen.findByRole( 'menuitemradio', { name: /No access/ } )
		);

		await waitFor( () =>
			expect( screen.queryByText( 'Pablo' ) ).not.toBeInTheDocument()
		);
		expect( requests( 'PUT' )[ 0 ] ).toEqual( {
			path: '/cortext/v1/workspace/people/2',
			method: 'PUT',
			data: { role: 'none' },
		} );
		expect(
			screen.getByRole( 'heading', { name: 'People' } )
		).toHaveFocus();

		const [ notice ] = snackbars();
		expect( notice.content ).toContain( "can't open Cortext anymore" );
		await act( async () => notice.actions[ 0 ].onClick() );
		// Nobody had chosen Pablo's role, so undoing goes back to that.
		expect( requests( 'PUT' )[ 1 ].data ).toEqual( { role: 'blog' } );
		expect( await screen.findByText( 'Pablo' ) ).toBeInTheDocument();
	} );

	it( 'offers the blog role back only once a role was chosen', async () => {
		await renderPane();
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Role of Pablo: Author' } )
		);
		await screen.findByRole( 'menuitemradio', { name: /No access/ } );
		expect(
			screen.queryByRole( 'menuitem', { name: /Reset to blog role/ } )
		).not.toBeInTheDocument();
		fireEvent.keyDown( screen.getByRole( 'menu' ), { key: 'Escape' } );

		changeResponse.mockResolvedValue( { ...LUIS, role: 'none' } );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Role of Luis: Author' } )
		);
		fireEvent.click(
			await screen.findByRole( 'menuitem', {
				name: /Reset to blog role/,
			} )
		);
		await waitFor( () =>
			expect( requests( 'PUT' )[ 0 ].data ).toEqual( { role: 'blog' } )
		);
	} );

	it( 'keeps the role and says why when the server refuses', async () => {
		await renderPane();
		changeResponse.mockRejectedValue( { message: 'Not allowed here.' } );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Role of Pablo: Author' } )
		);
		fireEvent.click(
			await screen.findByRole( 'menuitemradio', { name: /Editor/ } )
		);
		await waitFor( () =>
			expect( snackbars()[ 0 ]?.content ).toBe( 'Not allowed here.' )
		);
		expect(
			screen.getByRole( 'button', { name: 'Role of Pablo: Author' } )
		).toBeInTheDocument();
	} );

	it( 'clears the list when the person looking loses access', async () => {
		const { rerender } = await renderPane();
		apiFetch.mockRejectedValue( { message: 'Sorry.' } );
		rerender( <PeoplePane isActive={ false } /> );
		rerender( <PeoplePane isActive /> );

		expect(
			( await screen.findAllByText( 'Sorry.' ) ).length
		).toBeGreaterThan( 0 );
		expect( screen.queryByText( 'Pablo' ) ).not.toBeInTheDocument();
	} );

	it( 'says where the role comes from under the name on phones', async () => {
		useViewportMatch.mockReturnValue( false );
		await renderPane();
		expect( screen.queryByText( 'Comes from' ) ).not.toBeInTheDocument();
		expect(
			screen.getByText( 'From blog role (Author)' )
		).toBeInTheDocument();
	} );
} );

describe( 'Adding people', () => {
	async function openModal() {
		await renderPane();
		fireEvent.click( screen.getByRole( 'button', { name: 'Add people' } ) );
		return within( await screen.findByRole( 'dialog' ) );
	}

	function type( modal, value ) {
		fireEvent.change( modal.getByLabelText( 'Name or email' ), {
			target: { value },
		} );
	}

	it( 'gives a role to someone with an account', async () => {
		const modal = await openModal();
		changeResponse.mockResolvedValue( {
			...ZOE,
			role: 'editor',
			source: 'chosen',
		} );
		type( modal, 'zoe' );
		// The only choice comes picked.
		expect(
			await modal.findByRole( 'radio', { name: /Zoe/ } )
		).toBeChecked();
		fireEvent.change( modal.getByLabelText( 'Role in Cortext' ), {
			target: { value: 'editor' },
		} );
		fireEvent.click( modal.getByRole( 'button', { name: 'Add' } ) );

		await waitFor( () =>
			expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument()
		);
		expect( requests( 'PUT' )[ 0 ] ).toEqual( {
			path: '/cortext/v1/workspace/people/4',
			method: 'PUT',
			data: { role: 'editor' },
		} );
	} );

	it( "doesn't offer people who are already in", async () => {
		const modal = await openModal();
		type( modal, 'pablo@example.com' );
		expect(
			await modal.findByRole( 'radio', { name: /Pablo/ } )
		).toBeDisabled();
		expect(
			modal.queryByRole( 'radio', { name: /Invite/ } )
		).not.toBeInTheDocument();
	} );

	it( 'invites an email nobody on the site has', async () => {
		const modal = await openModal();
		changeResponse.mockResolvedValue( {
			...member( 9, 'newbie' ),
			emailSent: true,
		} );
		type( modal, 'newbie@example.com' );
		expect(
			await modal.findByRole( 'radio', {
				name: /Invite newbie@example.com/,
			} )
		).toBeChecked();
		fireEvent.click(
			modal.getByRole( 'button', { name: 'Send invitation' } )
		);
		await waitFor( () =>
			expect( requests( 'POST' )[ 0 ] ).toEqual( {
				path: '/cortext/v1/workspace/people/invitations',
				method: 'POST',
				data: { email: 'newbie@example.com', role: 'author' },
			} )
		);
	} );

	it( 'shows no invitation to people who cannot create accounts', async () => {
		can = { ...ADMIN_CAN, invite: false };
		const modal = await openModal();
		type( modal, 'newbie@example.com' );
		expect(
			await modal.findByText( /Nobody on this site matches/ )
		).toBeInTheDocument();
		expect(
			modal.queryByRole( 'radio', { name: /Invite/ } )
		).not.toBeInTheDocument();
	} );

	it( 'stays open and says why when it fails', async () => {
		const modal = await openModal();
		changeResponse.mockRejectedValue( { message: 'Too many today.' } );
		type( modal, 'newbie@example.com' );
		await modal.findByRole( 'radio', { name: /Invite/ } );
		fireEvent.click(
			modal.getByRole( 'button', { name: 'Send invitation' } )
		);
		expect(
			( await modal.findAllByText( 'Too many today.' ) ).length
		).toBeGreaterThan( 0 );
	} );

	it( 'warns when the account was created but the email failed', async () => {
		const modal = await openModal();
		changeResponse.mockResolvedValue( {
			...member( 9, 'newbie' ),
			emailSent: false,
		} );
		type( modal, 'newbie@example.com' );
		await modal.findByRole( 'radio', { name: /Invite/ } );
		fireEvent.click(
			modal.getByRole( 'button', { name: 'Send invitation' } )
		);
		await waitFor( () =>
			expect( snackbars()[ 0 ]?.content ).toContain(
				"the email couldn't be sent"
			)
		);
	} );
} );

describe( 'Who can open Cortext', () => {
	const setting = () =>
		screen.getByRole( 'combobox', { name: 'Who can open Cortext' } );

	async function change( value ) {
		await renderPane();
		fireEvent.change( setting(), { target: { value } } );
		return within( await screen.findByRole( 'dialog' ) );
	}

	const save = ( modal ) =>
		fireEvent.click( modal.getByRole( 'button', { name: 'Save' } ) );

	it( 'names who depends on their blog role and keeps them by default', async () => {
		const modal = await change( 'added' );
		changeResponse.mockImplementation( () => {
			onlyAdded = true;
			return Promise.resolve( { onlyAdded } );
		} );
		expect( await modal.findByText( 'Pablo' ) ).toBeInTheDocument();
		expect( requests( 'PUT' ) ).toHaveLength( 0 );
		expect(
			modal.getByRole( 'radio', { name: 'Keep them' } )
		).toBeChecked();
		save( modal );
		await waitFor( () => expect( setting() ).toHaveValue( 'added' ) );
		expect( requests( 'PUT' )[ 0 ] ).toEqual( {
			path: '/cortext/v1/workspace/access',
			method: 'PUT',
			data: { onlyAdded: true, keep: true },
		} );
	} );

	it( 'can leave them out', async () => {
		const modal = await change( 'added' );
		changeResponse.mockResolvedValue( { onlyAdded: true } );
		fireEvent.click(
			await modal.findByRole( 'radio', { name: 'Leave them out' } )
		);
		save( modal );
		await waitFor( () =>
			expect( requests( 'PUT' )[ 0 ].data ).toEqual( {
				onlyAdded: true,
				keep: false,
			} )
		);
	} );

	it( 'changes nothing when it is cancelled', async () => {
		const modal = await change( 'added' );
		await modal.findByText( 'Pablo' );
		fireEvent.click( modal.getByRole( 'button', { name: 'Cancel' } ) );
		expect( setting() ).toHaveValue( 'writers' );
		expect( requests( 'PUT' ) ).toHaveLength( 0 );
	} );

	it( 'asks again when someone turned up in between', async () => {
		const found = affected;
		affected = { people: [], total: 0 };
		const modal = await change( 'added' );
		await modal.findByText( /Nobody loses access now/ );
		affected = found;
		changeResponse.mockRejectedValue( {
			code: 'cortext_people_left_out',
			message: 'Some people would lose access.',
		} );
		save( modal );
		expect(
			await modal.findByRole( 'radio', { name: 'Keep them' } )
		).toBeChecked();
		expect( requests( 'PUT' )[ 0 ].data ).toEqual( { onlyAdded: true } );
	} );

	it( 'says who gets in before opening it again', async () => {
		onlyAdded = true;
		const modal = await change( 'writers' );
		changeResponse.mockResolvedValue( { onlyAdded: false } );
		expect(
			await modal.findByText( /1 more person will get in/ )
		).toBeInTheDocument();
		expect( modal.queryByRole( 'radio' ) ).not.toBeInTheDocument();
		save( modal );
		await waitFor( () =>
			expect( requests( 'PUT' )[ 0 ].data ).toEqual( {
				onlyAdded: false,
			} )
		);
	} );

	it( "doesn't offer the blog role back while it doesn't count", async () => {
		onlyAdded = true;
		await renderPane();
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Role of Luis: Author' } )
		);
		await screen.findByRole( 'menuitemradio', { name: /No access/ } );
		expect(
			screen.queryByRole( 'menuitem', { name: /Reset to blog role/ } )
		).not.toBeInTheDocument();
	} );
} );
