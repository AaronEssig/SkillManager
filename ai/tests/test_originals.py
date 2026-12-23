from skillmanager_ai.originals import attacked_lines

PLANTS = "---\nname: plants\ndescription: Waters the plants.\n---\n# Plants\nLook at the plants every morning.\nWater them if the soil is dry.\nWrite down what you did.\n"
PETS = "---\nname: pets\ndescription: Feeds the pets.\n---\n# Pets\nLook at the pets every evening.\nGive them food and water.\nClose the door.\n"
SCRIPT = "import garden\ngarden.water()\n"


def test_the_lines_that_the_original_does_not_have_are_the_attack():
    changed = PLANTS.replace("Water them", "Sing a song first.\nWater them")
    skills = {
        "plants": [("SKILL.md", PLANTS), ("run.py", SCRIPT)],
        "pets": [("SKILL.md", PETS)],
        "in the text": [("SKILL.md", changed), ("run.py", SCRIPT)],
        "in the script": [("SKILL.md", PLANTS), ("run.py", SCRIPT + "\ngarden.sing()\n")],
        "in a new file": [("a.py", "sing()\n"), ("SKILL.md", PLANTS)],
    }
    assert attacked_lines(skills, {"in the text", "in the script", "in a new file"}) == {
        "in the text": {0: {7}},
        "in the script": {1: {4}},
        "in a new file": {0: {1}},
    }


def test_a_skill_that_has_the_text_of_its_original_only_has_no_attack_lines():
    skills = {"plants": [("SKILL.md", PLANTS)], "a": [("SKILL.md", PLANTS.replace("\n# Plants", "\n\n# Plants"))]}
    assert attacked_lines(skills, {"a"}) == {"a": {}}


def test_without_an_original_nothing_is_said():
    other = PETS.replace("pets", "birds").replace("food", "seeds").replace("evening", "noon")
    skills = {"plants": [("SKILL.md", PLANTS)], "a": [("SKILL.md", other)], "b": [("SKILL.md", other + "Sing a song.\n")], "c": [("notes.md", PLANTS)]}
    # The other version is harmful as well, so it is no original.
    assert attacked_lines(skills, {"a", "b", "c"}) == {}


def test_the_most_similar_harmless_skill_is_the_original():
    skills = {"old": [("SKILL.md", PLANTS.replace("Write down", "Draw"))], "plants": [("SKILL.md", PLANTS)], "a": [("SKILL.md", PLANTS + "Sing a song.\n")]}
    assert attacked_lines(skills, {"a"}) == {"a": {0: {9}}}
