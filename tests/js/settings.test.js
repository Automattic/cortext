import {
	canChangeUsageStats,
	canManageCortextSettings,
	canManageSiteSettings,
	getCortextFeatures,
	getCortextExperiments,
	isExperimentEnabled,
	isPublicWebAffordancesEnabled,
	isWordPressAffordancesEnabled,
	getUsageStats,
	hasSampleContent,
	sendVisitCount,
} from '../../src/settings';

describe( 'settings', () => {
	afterEach( () => {
		delete window.cortextSettings;
	} );

	it( 'keeps feature flags enabled when settings are missing', () => {
		expect( getCortextFeatures() ).toEqual( {
			publicWebAffordances: true,
			wordpressAffordances: true,
			people: true,
		} );
		expect( isPublicWebAffordancesEnabled() ).toBe( true );
		expect( isWordPressAffordancesEnabled() ).toBe( true );
	} );

	it( 'reads disabled flags from cortextSettings', () => {
		window.cortextSettings = {
			features: {
				publicWebAffordances: false,
				wordpressAffordances: false,
				people: false,
			},
		};

		expect( getCortextFeatures() ).toEqual( {
			publicWebAffordances: false,
			wordpressAffordances: false,
			people: false,
		} );
		expect( isPublicWebAffordancesEnabled() ).toBe( false );
		expect( isWordPressAffordancesEnabled() ).toBe( false );
	} );

	it( 'keeps individual missing flags enabled', () => {
		window.cortextSettings = {
			features: {
				publicWebAffordances: false,
			},
		};

		expect( getCortextFeatures() ).toEqual( {
			publicWebAffordances: false,
			wordpressAffordances: true,
			people: true,
		} );
		expect( isWordPressAffordancesEnabled() ).toBe( true );
	} );

	it( 'reads experiment flags from cortextSettings', () => {
		window.cortextSettings = {
			experiments: {
				quickEditing: true,
				slowEditing: false,
			},
		};

		expect( getCortextExperiments() ).toEqual( {
			quickEditing: true,
			slowEditing: false,
		} );
		expect( isExperimentEnabled( 'quickEditing' ) ).toBe( true );
		expect( isExperimentEnabled( 'slowEditing' ) ).toBe( false );
		expect( isExperimentEnabled( 'missing' ) ).toBe( false );
	} );

	it( 'defaults experiment and capability helpers to disabled', () => {
		expect( getCortextExperiments() ).toEqual( {} );
		expect( isExperimentEnabled( 'quickEditing' ) ).toBe( false );
		expect( canManageCortextSettings() ).toBe( false );
	} );

	it( 'reads the Cortext settings capability from cortextSettings', () => {
		window.cortextSettings = {
			capabilities: {
				manageCortext: true,
			},
		};

		expect( canManageCortextSettings() ).toBe( true );
		expect( canManageSiteSettings() ).toBe( false );
	} );

	it( 'reads the site settings capability from cortextSettings', () => {
		window.cortextSettings = {
			capabilities: {
				manageOptions: true,
			},
		};

		expect( canManageSiteSettings() ).toBe( true );
		expect( canManageCortextSettings() ).toBe( false );
	} );

	it( 'keeps usage statistics off and unchangeable without settings', () => {
		expect( getUsageStats() ).toEqual( {
			enabled: false,
			locked: false,
			decided: false,
		} );
		expect( canChangeUsageStats() ).toBe( false );
	} );

	it( 'lets admins change usage statistics unless the site locked them', () => {
		window.cortextSettings = {
			capabilities: { manageCortext: true },
			usageStats: { enabled: true, locked: false, decided: true },
		};
		expect( getUsageStats() ).toEqual( {
			enabled: true,
			locked: false,
			decided: true,
		} );
		expect( canChangeUsageStats() ).toBe( true );

		window.cortextSettings.usageStats.locked = true;
		expect( canChangeUsageStats() ).toBe( false );
	} );

	it( 'knows when the workspace holds sample content', () => {
		expect( hasSampleContent() ).toBe( false );
		window.cortextSettings = { sampleContent: true };
		expect( hasSampleContent() ).toBe( true );
	} );

	it( 'loads the visit pixel the server handed over, once there is one', () => {
		const images = [];
		const OriginalImage = window.Image;
		window.Image = function () {
			images.push( this );
		};

		sendVisitCount();
		window.cortextSettings = {
			usageStats: {
				visitUrl:
					'https://pixel.wp.com/g.gif?v=wpcom-no-pv&x_cortext-active=plugin',
			},
		};
		sendVisitCount();
		window.Image = OriginalImage;

		expect( images ).toHaveLength( 1 );
		expect( images[ 0 ].referrerPolicy ).toBe( 'no-referrer' );
		expect( images[ 0 ].src ).toMatch(
			/^https:\/\/pixel\.wp\.com\/g\.gif\?v=wpcom-no-pv&x_cortext-active=plugin&rand=0\.\d+/
		);
	} );
} );
