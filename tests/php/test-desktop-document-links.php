<?php
/**
 * Tests for Cortext\Frontend\DesktopDocumentLinks.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Frontend\DesktopDocumentLinks;
use WorDBless\BaseTestCase;
use WP_Post;

final class Test_Desktop_Document_Links extends BaseTestCase {

	public function test_app_url_ends_with_the_id_the_router_resolves_by(): void {
		$post = new WP_Post(
			(object) array(
				'ID'        => 301,
				'post_name' => 'music-catalog',
			)
		);

		$url = DesktopDocumentLinks::app_url( $post );

		$this->assertStringStartsWith( admin_url( 'admin.php?' ), $url );
		wp_parse_str( (string) wp_parse_url( $url, PHP_URL_QUERY ), $query );
		$this->assertSame( 'cortext', $query['page'] );
		$this->assertSame( '/music-catalog-301', $query['p'] );
	}

	public function test_app_url_uses_the_id_alone_without_a_slug(): void {
		$post = new WP_Post(
			(object) array(
				'ID'        => 42,
				'post_name' => '',
			)
		);

		wp_parse_str(
			(string) wp_parse_url( DesktopDocumentLinks::app_url( $post ), PHP_URL_QUERY ),
			$query
		);
		$this->assertSame( '/42', $query['p'] );
	}

	public function test_app_url_without_a_document_is_the_app_home(): void {
		wp_parse_str(
			(string) wp_parse_url( DesktopDocumentLinks::app_url( null ), PHP_URL_QUERY ),
			$query
		);
		$this->assertSame( array( 'page' => 'cortext' ), $query );
	}

	public function test_regular_installs_keep_public_permalinks(): void {
		$links = new DesktopDocumentLinks();
		$links->register();

		$this->assertFalse( has_action( 'template_redirect', array( $links, 'redirect_to_app' ) ) );
	}

	/**
	 * Desktop defines the constant before the plugin loads.
	 *
	 * @runInSeparateProcess
	 * @preserveGlobalState disabled
	 */
	public function test_desktop_redirects_permalinks_into_the_app(): void {
		define( 'CORTEXT_DESKTOP', true );

		$links = new DesktopDocumentLinks();
		$links->register();

		$this->assertSame( 10, has_action( 'template_redirect', array( $links, 'redirect_to_app' ) ) );
	}

	public function test_addresses_without_a_document_open_the_app_home(): void {
		$location = null;
		$stop     = static function ( string $to ) use ( &$location ): void {
			$location = $to;
			throw new \RuntimeException( 'redirected' );
		};
		add_filter( 'wp_redirect', $stop );

		$previous            = $GLOBALS['wp_query'] ?? null;
		$GLOBALS['wp_query'] = new \WP_Query();
		$GLOBALS['wp_query']->set( 'post_type', 'crtxt_document' );
		$GLOBALS['wp_query']->set( 'crtxt_document', '' );
		try {
			( new DesktopDocumentLinks() )->redirect_to_app();
		} catch ( \RuntimeException $redirected ) {
			unset( $redirected );
		} finally {
			remove_filter( 'wp_redirect', $stop );
			$GLOBALS['wp_query'] = $previous;
		}

		$this->assertSame( DesktopDocumentLinks::app_url( null ), $location );
	}
}
