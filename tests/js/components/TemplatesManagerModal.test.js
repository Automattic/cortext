import { act, fireEvent, render, screen } from '@testing-library/react';

jest.mock( '@wordpress/i18n', () => ( { __: ( value ) => value } ) );

jest.mock( '@wordpress/icons', () => ( { plus: 'plus' } ) );

jest.mock( '../../../src/components/rowDetailUtils', () => ( {
	ROW_DETAIL_MODE_ICONS: { full: 'fullscreen' },
	ROW_DETAIL_MODE_LABELS: { full: 'Full screen' },
} ) );

jest.mock( '../../../src/components/ShellStyleProvider', () => ( {
	__esModule: true,
	default: ( { children } ) => <>{ children }</>,
} ) );

jest.mock( '@wordpress/components', () => ( {
	__esModule: true,
	Button: ( { children, label, onClick, disabled } ) => (
		<button type="button" onClick={ onClick } disabled={ disabled }>
			{ children ?? label }
		</button>
	),
	Modal: ( { children, title, headerActions } ) => (
		<div role="dialog" aria-label={ title }>
			{ headerActions }
			{ children }
		</div>
	),
} ) );

jest.mock( '../../../src/components/TemplatesList', () => ( props ) => (
	<div>
		<button type="button" onClick={ () => props.onEdit( 5 ) }>
			Edit 5
		</button>
		{ props.onUse ? (
			<button type="button" onClick={ () => props.onUse( { id: 5 } ) }>
				Use 5
			</button>
		) : null }
		{ props.error ? <div role="alert">{ props.error }</div> : null }
	</div>
) );

const mockOpenTemplate = jest.fn();
const mockOpenTemplatesList = jest.fn();
const mockCreateTemplate = jest.fn();
jest.mock( '../../../src/templates', () => ( {
	useCreateTemplate: () => mockCreateTemplate,
	useOpenTemplate: () => mockOpenTemplate,
	useOpenTemplatesList: () => mockOpenTemplatesList,
	useTemplatesTitles: () => ( {
		manage: 'Task templates',
		pick: 'New Task from a template',
	} ),
} ) );

import TemplatesManagerModal from '../../../src/components/TemplatesManagerModal';

function renderModal( props = {} ) {
	const onClose = jest.fn();
	render(
		<TemplatesManagerModal
			kind="row"
			collectionId={ 7 }
			onClose={ onClose }
			{ ...props }
		/>
	);
	return onClose;
}

beforeEach( () => {
	mockOpenTemplate.mockReset();
	mockOpenTemplatesList.mockReset();
	mockCreateTemplate.mockReset();
} );

describe( 'TemplatesManagerModal', () => {
	it( "closes and opens the template, in the peek when it's a collection's", () => {
		const onClose = renderModal();

		fireEvent.click( screen.getByRole( 'button', { name: 'Edit 5' } ) );

		expect( onClose ).toHaveBeenCalled();
		expect( mockOpenTemplate ).toHaveBeenCalledWith( 5, {
			collectionId: 7,
		} );
	} );

	it( 'says what the templates are for', () => {
		renderModal();

		expect(
			screen.getByRole( 'dialog', { name: 'Task templates' } )
		).toBeInTheDocument();
	} );

	it( 'closes and creates from the picked template', () => {
		const onUse = jest.fn();
		const onClose = renderModal( { onUse } );

		fireEvent.click( screen.getByRole( 'button', { name: 'Use 5' } ) );

		expect( onClose ).toHaveBeenCalled();
		expect( onUse ).toHaveBeenCalledWith( { id: 5 } );
	} );

	it( 'titles the picker and leaves out full screen', () => {
		renderModal( { onUse: jest.fn() } );

		expect(
			screen.getByRole( 'dialog', { name: 'New Task from a template' } )
		).toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Full screen' } )
		).not.toBeInTheDocument();
	} );

	it( 'starts a template in its collection and closes', async () => {
		mockCreateTemplate.mockResolvedValueOnce( { id: 9 } );
		const onClose = renderModal();

		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'New template' } )
			);
		} );

		expect( mockCreateTemplate ).toHaveBeenCalledWith( {
			kind: 'row',
			collectionId: 7,
		} );
		expect( onClose ).toHaveBeenCalled();
	} );

	it( "stays open and says so when a template can't be created", async () => {
		mockCreateTemplate.mockRejectedValueOnce( new Error( 'Nope' ) );
		const onClose = renderModal();

		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'New template' } )
			);
		} );

		expect( screen.getByRole( 'alert' ) ).toHaveTextContent( 'Nope' );
		expect( onClose ).not.toHaveBeenCalled();
	} );

	it( 'opens the list full screen', () => {
		const onClose = renderModal();

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Full screen' } )
		);

		expect( onClose ).toHaveBeenCalled();
		expect( mockOpenTemplatesList ).toHaveBeenCalledWith( 7 );
	} );
} );
