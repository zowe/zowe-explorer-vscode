Feature: Report environment details

Scenario: User reports their environment details for a bug report
    Given a user who is looking at the Zowe Explorer tree views
    When a user runs "Report Environment Details" from the command palette
    Then a Markdown editor opens with the environment details
    And the environment details show the running Zowe Explorer and VS Code versions
    And the environment details count the profiles in the team configuration by type
    And the environment details describe the workspace by its kind and folder schemes only
    And the environment details leave out profile names, hosts and user IDs
