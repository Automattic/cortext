<?php
/**
 * Tests for Cortext\Theming\Themes and the appearance user meta.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Theming\Preferences;
use Cortext\Theming\Themes;
use WorDBless\BaseTestCase;

final class Test_Theming_Themes extends BaseTestCase {

	public function set_up(): void {
		parent::set_up();
		( new Preferences() )->register_meta();
	}

	public function tear_down(): void {
		unregister_meta_key( 'user', Preferences::META_KEY );
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_css_paints_the_default_theme_without_attributes(): void {
		$css = Themes::css();

		$this->assertStringStartsWith( ':root,:root[data-cortext-theme="cortext"]{', $css );
		$this->assertStringContainsString( '--cortext-accent:#0a1530;', $css );
	}

	public function test_css_scopes_the_dark_variant_to_the_scheme_attribute(): void {
		$this->assertMatchesRegularExpression(
			'/:root\[data-cortext-theme="cortext"\]\[data-cortext-scheme="dark"\]\{color-scheme:dark;[^}]*--cortext-shell-surface:#2a2a2a;/',
			Themes::css()
		);
	}

	public function test_visitor_css_darkens_collection_views_too(): void {
		$css = Themes::visitor_css();

		$this->assertStringStartsWith( '@media (prefers-color-scheme: dark)', $css );
		$this->assertStringContainsString( '--wpds-color-background-surface-neutral-strong:var(--cortext-canvas-surface);', $css );
	}

	public function test_dark_variants_only_override_light_tokens(): void {
		foreach ( Themes::all() as $id => $theme ) {
			$this->assertSame(
				array(),
				array_diff_key( $theme['variants']['dark'], $theme['variants']['light'] ),
				"Theme $id has dark tokens with no light value."
			);
		}
	}

	public function test_user_appearance_defaults_when_nothing_is_stored(): void {
		$user_id = $this->create_user();

		$this->assertSame(
			array(
				'theme'       => 'cortext',
				'colorScheme' => 'auto',
				'stored'      => false,
			),
			Themes::user_appearance( $user_id )
		);
	}

	public function test_user_appearance_drops_unknown_values(): void {
		$user_id = $this->create_user();
		update_user_meta(
			$user_id,
			Preferences::META_KEY,
			array(
				'theme'       => 'gone',
				'colorScheme' => 'sepia',
			)
		);

		$this->assertSame(
			array(
				'theme'       => 'cortext',
				'colorScheme' => 'auto',
				'stored'      => true,
			),
			Themes::user_appearance( $user_id )
		);
	}

	public function test_users_save_their_own_appearance_over_rest(): void {
		$user_id = $this->create_user();
		wp_set_current_user( $user_id );

		$request = new \WP_REST_Request( 'POST', '/wp/v2/users/me' );
		$request->set_body_params(
			array(
				'meta' => array(
					Preferences::META_KEY => array(
						'theme'       => 'cortext',
						'colorScheme' => 'dark',
					),
				),
			)
		);
		$response = rest_do_request( $request );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 'dark', Themes::user_appearance( $user_id )['colorScheme'] );
	}

	public function test_rest_rejects_unknown_schemes(): void {
		$user_id = $this->create_user();
		wp_set_current_user( $user_id );

		$request = new \WP_REST_Request( 'POST', '/wp/v2/users/me' );
		$request->set_body_params(
			array(
				'meta' => array(
					Preferences::META_KEY => array(
						'theme'       => 'cortext',
						'colorScheme' => 'sepia',
					),
				),
			)
		);

		$this->assertSame( 400, rest_do_request( $request )->get_status() );
	}

	private function create_user(): int {
		return (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'cortext_', false ),
				'user_pass'  => 'password',
				'role'       => 'editor',
			)
		);
	}
}
