// Seat letters are grouped by real aisle, facing the nose. See each layout for references.
export default {
  "a319": [
    {
      name: "Standard",
      source: "https://knowmyseat.com/aircraft/ua-united--a319-100",
      sources: [
        "https://www.aerolopa.com/ua-19f"
      ],
      counts: {
        F: 12,
        E: 36,
        Y: 78
      },
      rows: [
        "1-3 AB/EF F",
        "7-8 ABC/DEF E",
        "10-11 ABC/DEF E",
        "15 ABC/DEF E",
        "21 ABC/DEF E",
        "22-32 ABC/DEF Y",
        "34-35 ABC/DEF Y"
      ],
      exit: "21A 21B 21C 21D 21E 21F",
      limited: "35A 35B 35C 35D 35E 35F",
      notes: [
        [
          "1A 1B 1E 1F 7A 7B 7C 7D 7E 7F 21A 21B 21C 21D 21E 21F",
          "Plan to store bags overhead for takeoff and landing."
        ],
        [
          "1A 1B 1E 1F 35A 35B 35C 35D 35E 35F",
          "The galley is nearby."
        ],
        [
          "34A 34B 34C 34D 34E 34F 35A 35B 35C 35D 35E 35F",
          "Expect foot traffic near the lavatory."
        ]
      ]
    }
  ],
  "a320": [
    {
      name: "Standard",
      source: "https://knowmyseat.com/aircraft/ua-united--a320-200",
      sources: [
        "https://www.aerolopa.com/ua-32s"
      ],
      counts: {
        F: 12,
        E: 42,
        Y: 96
      },
      rows: [
        "1-3 AB/EF F",
        "7-8 ABC/DEF E",
        "10-12 ABC/DEF E",
        "20-21 ABC/DEF E",
        "22-32 ABC/DEF Y",
        "34-38 ABC/DEF Y"
      ],
      exit: "20A 20B 20C 20D 20E 20F 21A 21B 21C 21D 21E 21F",
      limited: "38A 38B 38C 38D 38E 38F",
      notes: [
        [
          "1A 1B 1E 1F 7A 7B 7C 7D 7E 7F 20A 20B 20C 20D 20E 20F 21A 21B 21C 21D 21E 21F",
          "Plan to store bags overhead for takeoff and landing."
        ],
        [
          "1A 1B 1E 1F 38A 38B 38C 38D 38E 38F",
          "The galley is nearby."
        ],
        [
          "37A 37B 37C 37D 37E 37F 38A 38B 38C 38D 38E 38F",
          "Expect foot traffic near the lavatory."
        ]
      ]
    }
  ],
  "a321neo": [
    {
      name: "Domestic",
      source: "https://knowmyseat.com/aircraft/ua-united--a321neo",
      sources: [
        "https://www.aerolopa.com/ua-21n"
      ],
      counts: {
        F: 20,
        E: 57,
        Y: 123
      },
      rows: [
        "1-5 AB/EF F",
        "7 -/DEF E",
        "8-11 ABC/DEF E",
        "12 ABC/DEF Y",
        "14-16 ABC/DEF Y",
        "20-22 ABC/DEF E",
        "23-26 ABC/DEF YE",
        "27-32 ABC/DEF Y",
        "34-41 ABC/DEF Y",
        "42 ABC/- Y"
      ],
      exit: "20A 20B 20C 20D 20E 20F 21A 21B 21C 21D 21E 21F",
      offset: "30A 30F 31A 31F 42A",
      limited: "5A 5B 42A 42B 42C",
      notes: [
        [
          "1A 1B 1E 1F 8A 8B 8C 20A 20B 20C 20D 20E 20F 21A 21B 21C 21D 21E 21F",
          "Plan to store bags overhead for takeoff and landing."
        ],
        [
          "1A 1B 1E 1F 41A 41B 41C 41D 41E 41F 42A 42B 42C",
          "The galley is nearby."
        ],
        [
          "5A 5B 5E 5F 7D 7E 7F 8A 8B 8C 8D 8E 8F 41A 41B 41C 41D 41E 41F 42A 42B 42C",
          "Expect foot traffic near the lavatory."
        ]
      ]
    },
    {
      name: "XLR",
      source: "https://knowmyseat.com/aircraft/ua-united--a321neo-xlr",
      sources: [
        "https://www.aerolopa.com/ua-21l",
        "https://www.aerotime.aero/articles/united-airlines-a321xlr-debuts-internationally-with-flights-to-amsterdam-dublin"
      ],
      counts: {
        J: 20,
        W: 12,
        E: 34,
        Y: 84
      },
      rows: [
        "1-10 A/F J",
        "20-22 AB/EF W",
        "30-31 ABC/DEF E",
        "32 AC/DF E",
        "34-36 ABC/DEF E",
        "37-50 ABC/DEF Y"
      ],
      doors: true,
      exit: "30A 30B 30C 30D 30E 30F 31A 31B 31C 31D 31E 31F",
      limited: "50A 50B 50C 50D 50E 50F",
      noWindow: "42A 42F",
      notes: [
        [
          "20A 20B 20E 20F 30A 30B 30C 30D 30E 30F 31A 31B 31C 31D 31E 31F",
          "Plan to store bags overhead for takeoff and landing."
        ],
        [
          "1A 1F 50A 50B 50C 50D 50E 50F",
          "The galley is nearby."
        ],
        [
          "49A 49B 49C 49D 49E 49F 50A 50B 50C 50D 50E 50F",
          "Expect foot traffic near the lavatory."
        ]
      ]
    }
  ]
};
