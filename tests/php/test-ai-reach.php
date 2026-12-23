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
				'<a href="http://x/?crtxt_document=before-moving-secreto" data-type="crtxt_document" data-id="7">Secret</a>',
			) as $link
		) {
			$content = $reach->conceal( "<p>See {$link} soon</p>" );
			$this->assertStringNotContainsString( 'Secret', $content );
			$this->assertStringNotContainsString( 'secreto', $content );
			$this->assertStringContainsString( ' soon</p>', $content );
		}
		$visible = '<a data-crtxt-mention="77" href="http://x/?p=77">Plan</a> <a href="https://example.org/?q=7">7</a> <a href="http://x/?crtxt_document=team/plan" data-id="77">Plan</a>';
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
