<?php
/**
 * Tests for the documents AI tools can't reach.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Abilities\AiReach;
use WorDBless\BaseTestCase;

final class Test_Ai_Reach extends BaseTestCase {

	public function test_the_app_itself_is_never_limited(): void {
		$reach = new AiReach();
		$reach->register();

		$this->assertFalse( has_action( 'init', array( $reach, 'limit' ) ) );
	}

	public function test_denies_only_what_is_out_of_reach(): void {
		$reach = $this->reach_without( array( 7, 9 ) );
		// Its documents need it for their properties.
		( new \ReflectionProperty( $reach, 'unnamed' ) )->setValue( $reach, array( 9 => true ) );

		$this->assertSame( array( 'do_not_allow' ), $reach->deny( array( 'edit_posts' ), 'edit_post', 1, array( 7 ) ) );
		$this->assertSame( array( 'edit_posts' ), $reach->deny( array( 'edit_posts' ), 'edit_post', 1, array( 8 ) ) );
		$this->assertSame( array( 'edit_posts' ), $reach->deny( array( 'edit_posts' ), 'edit_post', 1, array( 9 ) ) );
	}

	public function test_conceals_names_in_mentions_and_links(): void {
		$reach = $this->reach_without( array( 7 ) );
		( new \ReflectionProperty( $reach, 'slugs' ) )->setValue( $reach, array( 'plan-secreto-ñ' => true ) );

		foreach (
			array(
				'<a class="cortext-mention" data-crtxt-mention="7" href="http://x/?p=7"><strong>Secret</strong></a>',
				'<a href="http://x/?post_type=crtxt_document&amp;p=7">Secret</a>',
				'<a href="http://x/?crtxt_document=plan-secreto-%C3%B1">Secret</a>',
				'<a href="http://x/?crtxt_document=team/plan-secreto-%C3%B1">Secret</a>',
				'<a href="http://x/?crtxt_document=team%2Fplan-secreto-%C3%B1#top">Secret</a>',
				'<a href="http://x/wp-admin/admin.php?page=cortext&p=%2Fplan-secreto-7">Secret</a>',
				'<a href="http://x/wp-admin/admin.php?page=cortext&amp;p=/plan-secreto-7">Secret</a>',
				'<a href="http://x/wp-admin/admin.php?page=cortext&#038;p=%2F7">Secret</a>',
				'<a href="http://x/wp-admin/admin.php?page=cortext&p=%2Fteam-8&peek=side%3Aplan-secreto-7">Secret</a>',
				'<a title="a>b" href="http://x/?p=7">Secret</a>',
				"<a href=http://x/?p=7 title='a>b'>Secret</a>",
				'<A HREF="http://x/?p=7">Sec<b>Secret</b></A >',
				'<a href="http://x/?crtxt_document=before-moving-secreto" data-type="crtxt_document" data-id="7">Secret</a>',
			) as $link
		) {
			$content = $reach->conceal( "<p>See {$link} soon</p>" );
			$this->assertStringNotContainsString( 'Secret', $content );
			$this->assertStringNotContainsString( 'secreto', $content );
			$this->assertStringContainsString( ' soon</p>', $content );
		}
		$this->assertSame( '<p>See [a document that isn’t shared with AI apps]', $reach->conceal( '<p>See <a href="http://x/?p=7">Secret</p>' ) );
		$this->assertSame(
			'[a document that isn’t shared with AI apps]<a href="http://x/?p=8">Plan</a>',
			$reach->conceal( '<a href="http://x/?p=7">Secret <a href="http://x/?p=8">Plan</a>' )
		);
		$visible = '<a href="http://x/wp-admin/admin.php?page=cortext&p=%2Fplan-7-8">Plan</a> <a data-crtxt-mention="77" href="http://x/?p=77">Plan</a> <a href="https://example.org/?q=7">7</a> <a href="http://x/?crtxt_document=team/plan" data-id="77">Plan</a>';
		$this->assertSame( $visible, $reach->conceal( $visible ) );
	}

	public function test_the_address_of_a_document_within_reach_does_not_name_the_ones_above(): void {
		$reach = $this->reach_without( array( 7 ) );
		( new \ReflectionProperty( $reach, 'slugs' ) )->setValue( $reach, array( 'secret' => true ) );

		$this->assertSame(
			'<a href="http://x/?crtxt_document=team/plan&amp;a=1#top">Plan</a>',
			$reach->conceal( '<a href="http://x/?crtxt_document=secret/team/plan&amp;a=1#top">Plan</a>' )
		);
	}

	public function test_conceals_bookmarks(): void {
		$reach = $this->reach_without( array( 7 ) );
		( new \ReflectionProperty( $reach, 'slugs' ) )->setValue( $reach, array( 'secret' => true ) );

		foreach ( array( 'http://x/?crtxt_document=team/secret', 'http://x/?crtxt_document=secret&a=1', 'http://x/?a=1&crtxt_document=secret', 'http://x/?a=1&p=7', 'http://x/wp-admin/admin.php?page=cortext&p=%2Fteam-secret-7' ) as $url ) {
			$attributes = array(
				'url'   => $url,
				'title' => 'Secret',
			);
			$written    = array( '<!-- wp:cortext/bookmark ' . wp_json_encode( $attributes ) . ' /-->', get_comment_delimited_block_content( 'cortext/bookmark', $attributes, '' ) );
			foreach ( $written as $block ) {
				$content = $reach->conceal( $block . '<p>Soon</p>' );
				$this->assertDoesNotMatchRegularExpression( '/secret/i', $content );
				$this->assertStringContainsString( '<p>Soon</p>', $content );
			}
		}
		$visible = '<!-- wp:cortext/bookmark {"url":"http://x/?crtxt_document=team/plan","title":"Plan"} /-->';
		$this->assertSame( $visible, $reach->conceal( $visible ) );
	}

	public function test_conceals_saved_property_values_and_plain_addresses(): void {
		$reach = $this->reach_without( array( 7 ) );
		( new \ReflectionProperty( $reach, 'slugs' ) )->setValue( $reach, array( 'secret' => true ) );

		$this->assertSame(
			'<p>With <span class="cortext-property" data-crtxt-property="3"></span>. http://x/?crtxt_document=team soon</p>',
			$reach->conceal( '<p>With <span class="cortext-property" data-crtxt-property="3"><span class="cortext-property__relation">Secret</span></span>. http://x/?crtxt_document=team/secret soon</p>' )
		);
	}

	public function test_finds_the_values_with_the_address_of_a_document_out_of_reach(): void {
		$reach = $this->reach_without( array( 7 ) );
		( new \ReflectionProperty( $reach, 'slugs' ) )->setValue( $reach, array( 'secret' => true ) );

		$this->assertTrue( $reach->names_out_of_reach( 'http://x/?crtxt_document=team%2Fsecret' ) );
		$this->assertTrue( $reach->names_out_of_reach( '{"url":"http:\/\/x\/?crtxt_document=secret\/plan"}' ) );
		$this->assertTrue( $reach->names_out_of_reach( 'http://x/wp-admin/admin.php?page=cortext&p=%2Fplan-7' ) );
		$this->assertTrue( $reach->names_out_of_reach( '{"url":"http:\/\/x\/wp-admin\/admin.php?page=cortext\u0026p=\/plan-7"}' ) );
		$this->assertFalse( $reach->names_out_of_reach( 'http://x/wp-admin/admin.php?page=cortext&p=%2Fplan-7-8' ) );
		$this->assertFalse( $reach->names_out_of_reach( 'http://x/?crtxt_document=team/plan' ) );
		$this->assertFalse( $reach->names_out_of_reach( 'secret' ) );
		$this->assertFalse( $reach->names_out_of_reach( null ) );
	}

	public function test_the_collection_of_a_document_within_reach_can_be_in_its_address(): void {
		$reach = $this->reach_without( array( 7, 9 ) );
		( new \ReflectionProperty( $reach, 'unnamed' ) )->setValue( $reach, array( 9 => true ) );
		$row = 'http://x/wp-admin/admin.php?page=cortext&p=%2Fplan-8&collection=9&collectionRow=8';

		$this->assertFalse( $reach->names_out_of_reach( $row ) );
		$this->assertTrue( $reach->names_out_of_reach( str_replace( 'plan-8', 'team-9', $row ) ) );
		$this->assertTrue( $reach->names_out_of_reach( str_replace( 'Row=8', 'Row=7', $row ) ) );
	}

	/**
	 * Hiding and choosing, together and on their own.
	 *
	 * @dataProvider reaches
	 *
	 * @param int[]      $hidden Hidden from every tool.
	 * @param int[]|null $roots  Chosen for the tool, or null for all.
	 * @param int[]      $out    What it can't reach.
	 */
	public function test_works_out_what_a_tool_can_not_reach( array $hidden, ?array $roots, array $out ): void {
		$children = array(
			0  => array( 1, 4 ),
			1  => array( 2 ),
			2  => array( 3, 1 ),
			10 => array( 4 ),
		);
		$found    = array_keys( ( new \ReflectionMethod( AiReach::class, 'out_of_reach' ) )->invoke( null, $hidden, $roots, $children ) );
		sort( $found );
		$this->assertSame( $out, $found );
	}

	public static function reaches(): array {
		return array(
			'nothing hidden'            => array( array(), null, array() ),
			'with what is inside'       => array( array( 2 ), null, array( 1, 2, 3 ) ),
			'a collection\'s documents' => array( array( 10 ), null, array( 4, 10 ) ),
			'only what was chosen'      => array( array(), array( 4 ), array( 1, 2, 3, 10 ) ),
			'hidden wins over chosen'   => array( array( 3 ), array( 3 ), array( 1, 2, 3, 4, 10 ) ),
			'nothing chosen'            => array( array(), array(), array( 1, 2, 3, 4, 10 ) ),
			'a chosen one that is gone' => array( array(), array( 99 ), array( 1, 2, 3, 4, 10 ) ),
		);
	}

	private function reach_without( array $ids ): AiReach {
		$reach = new AiReach();
		( new \ReflectionProperty( $reach, 'out_of_reach' ) )->setValue( $reach, array_fill_keys( $ids, true ) );
		return $reach;
	}
}
