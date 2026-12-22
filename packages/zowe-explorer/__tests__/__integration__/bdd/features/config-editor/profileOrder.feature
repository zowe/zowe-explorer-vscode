@config-editor @profile-order
Feature: Preserve and change profile order in the config editor

  Background:
    Given the zowe team config file is restored from backup
    And the Config Editor is open with the shared team config
    And the Config Editor tutorial is closed
    When the user refreshes the Config Editor from disk
    Then the root profiles in the editor start with "zosmf1, zosmf2, zosmf3"

  Scenario Outline: Both edges of a gap show one centered insertion line in <view> view
    When the user switches to <view> view mode
    And the user starts dragging profile "zosmf1" for reordering
    And the user hovers over the bottom edge of profile "zosmf2"
    Then one insertion line is centered between profiles "zosmf2" and "zosmf3"
    When the user hovers over the top edge of profile "zosmf3"
    Then one insertion line is centered between profiles "zosmf2" and "zosmf3"
    When the user drops in the gap between profiles "zosmf2" and "zosmf3"
    Then the root profiles in the editor start with "zosmf2, zosmf1, zosmf3"
    And the root profiles on disk start with "zosmf1, zosmf2, zosmf3"
    When the user undoes the profile reorder
    Then the root profiles in the editor start with "zosmf1, zosmf2, zosmf3"
    When the user redoes the profile reorder
    Then the root profiles in the editor start with "zosmf2, zosmf1, zosmf3"
    When the user saves the changes
    Then the root profiles on disk start with "zosmf2, zosmf1, zosmf3"
    When the user refreshes the Config Editor from disk
    Then the root profiles in the editor start with "zosmf2, zosmf1, zosmf3"

    Examples:
      | view |
      | tree |
      | flat |

  Scenario Outline: Move a profile to the last and first position in <view> view
    When the user switches to <view> view mode
    And the user starts dragging profile "zosmf1" for reordering
    And the user hovers over the bottom edge of the last root profile
    And the user releases the dragged profile
    Then "zosmf1" is the last root profile in the editor
    When the user starts dragging profile "zosmf1" for reordering
    And the user hovers over the top edge of profile "zosmf2"
    And the user releases the dragged profile
    Then the root profiles in the editor start with "zosmf1, zosmf2, zosmf3"

    Examples:
      | view |
      | tree |
      | flat |

  Scenario: Renaming the middle profile keeps its file position
    When the user switches to tree view mode
    And the user opens the context menu on tree profile "zosmf2"
    And the user chooses "Rename" from the tree profile context menu
    And the user appends "_renamed" to the profile name in the modal
    And the user clicks the "rename confirm" button
    And the user saves the changes
    Then the root profiles on disk start with "zosmf1, zosmf2_renamed, zosmf3"
    When the user refreshes the Config Editor from disk
    Then the root profiles in the editor start with "zosmf1, zosmf2_renamed, zosmf3"
